import { browserTimers, type TimerApi } from '../playback/blob-url-registry';
import { AppError, isAbortError } from '@/shared/lib/errors';
import type { FileSystemFileHandleLike, SaveFilePickerOptionsLike } from '../storage/file-system-types';
import type { StoredAsset } from '../storage/types';

export type DeliveryMode = 'auto' | 'browser' | 'file-system-access';
export type DeliveryMethod = 'browser-download' | 'file-system-access';

export interface DeliveryResult {
  readonly method: DeliveryMethod;
  readonly fileName: string;
  readonly bytesWritten: number;
}

export interface DeliveryOptions {
  readonly mode?: DeliveryMode;
  readonly signal?: AbortSignal;
  readonly onProgress?: (savedBytes: number, totalBytes: number) => void;
}

export interface DeliveryDependencies {
  readonly createObjectUrl?: (blob: Blob) => string;
  readonly revokeObjectUrl?: (url: string) => void;
  readonly triggerDownload?: (url: string, fileName: string) => void;
  readonly pickFile?: (
    options?: SaveFilePickerOptionsLike,
  ) => Promise<FileSystemFileHandleLike>;
  readonly timers?: TimerApi;
  readonly revokeDelayMs?: number;
  /** Files at or above this size prefer File System Access when available. */
  readonly fileSystemThresholdBytes?: number;
  /** Refuse one-piece blob handoff from IndexedDB above this size. */
  readonly indexedDbBlobLimitBytes?: number;
}

export class DownloadDeliveryService {
  private readonly createObjectUrl: ((blob: Blob) => string) | null;
  private readonly revokeObjectUrl: ((url: string) => void) | null;
  private readonly triggerDownload: (url: string, fileName: string) => void;
  private readonly pickFile: DeliveryDependencies['pickFile'];
  private readonly timers: TimerApi;
  private readonly revokeDelayMs: number;
  private readonly fileSystemThresholdBytes: number;
  private readonly indexedDbBlobLimitBytes: number;

  constructor(dependencies: DeliveryDependencies = {}) {
    this.createObjectUrl =
      dependencies.createObjectUrl ??
      (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? (blob) => URL.createObjectURL(blob)
        : null);
    this.revokeObjectUrl =
      dependencies.revokeObjectUrl ??
      (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
        ? (url) => URL.revokeObjectURL(url)
        : null);
    this.triggerDownload = dependencies.triggerDownload ?? defaultTriggerDownload;
    this.pickFile = dependencies.pickFile;
    this.timers = dependencies.timers ?? browserTimers;
    this.revokeDelayMs = dependencies.revokeDelayMs ?? 1_500;
    this.fileSystemThresholdBytes =
      dependencies.fileSystemThresholdBytes ?? 128 * 1024 * 1024;
    this.indexedDbBlobLimitBytes =
      dependencies.indexedDbBlobLimitBytes ?? 256 * 1024 * 1024;
  }

  async deliver(asset: StoredAsset, options: DeliveryOptions = {}): Promise<DeliveryResult> {
    const mode = this.resolveMode(options.mode ?? 'auto', asset);

    if (mode === 'file-system-access') {
      return this.deliverWithFileSystemAccess(asset, options);
    }
    return this.deliverWithBrowserDownload(asset, options);
  }

  private resolveMode(mode: DeliveryMode, asset: StoredAsset): Exclude<DeliveryMode, 'auto'> {
    if (mode !== 'auto') return mode;
    if (this.pickFile && asset.size >= this.fileSystemThresholdBytes) {
      return 'file-system-access';
    }
    return 'browser';
  }

  private async deliverWithBrowserDownload(
    asset: StoredAsset,
    options: DeliveryOptions,
  ): Promise<DeliveryResult> {
    this.throwIfCancelled(options.signal);

    if (
      asset.storageKind === 'indexeddb' &&
      asset.size > this.indexedDbBlobLimitBytes
    ) {
      throw new AppError(
        'delivery-failed',
        'This file is too large to hand to the browser from IndexedDB in one piece.',
        {
          hint: 'Use a browser with the File System Access API (Chrome or Edge), or choose a smaller file. SaveVideos will not load the entire file into memory.',
          retryable: false,
        },
      );
    }
    if (!this.createObjectUrl || !this.revokeObjectUrl) {
      throw new AppError(
        'delivery-failed',
        'This browser cannot create a local download URL.',
        { retryable: false },
      );
    }

    let url: string;
    try {
      const file = await asset.getFile();
      url = this.createObjectUrl(file);
    } catch (error) {
      throw new AppError(
        'delivery-failed',
        'The prepared file could not be read back from storage.',
        { cause: error, retryable: false },
      );
    }

    try {
      this.triggerDownload(url, asset.name);
    } catch (error) {
      this.revokeObjectUrl(url);
      throw new AppError('delivery-failed', 'The browser download could not be started.', {
        cause: error,
        retryable: false,
      });
    }

    this.timers.schedule(() => {
      this.revokeObjectUrl?.(url);
    }, this.revokeDelayMs);

    return {
      method: 'browser-download',
      fileName: asset.name,
      bytesWritten: asset.size,
    };
  }

  private async deliverWithFileSystemAccess(
    asset: StoredAsset,
    options: DeliveryOptions,
  ): Promise<DeliveryResult> {
    this.throwIfCancelled(options.signal);
    if (!this.pickFile) {
      throw new AppError(
        'delivery-failed',
        'The File System Access API is not available in this browser.',
        { hint: 'Use the standard browser download instead.', retryable: false },
      );
    }

    let handle: FileSystemFileHandleLike;
    try {
      handle = await this.pickFile({
        suggestedName: asset.name,
        types: buildFileTypes(asset),
        excludeAcceptAllOption: false,
      });
    } catch (error) {
      if (isAbortError(error)) {
        throw new AppError('cancelled', 'Saving the file was cancelled.');
      }
      throw new AppError(
        'delivery-failed',
        'The browser did not grant access to the selected file.',
        {
          hint: 'Choose a location you can write to, or use the standard browser download.',
          cause: error,
          retryable: false,
        },
      );
    }

    let writable: Awaited<ReturnType<FileSystemFileHandleLike['createWritable']>>;
    try {
      writable = await handle.createWritable();
    } catch (error) {
      throw new AppError('delivery-failed', 'The destination file could not be opened.', {
        cause: error,
        retryable: false,
      });
    }

    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let saved = 0;
    try {
      const stream = await asset.createReadStream();
      reader = stream.getReader();

      while (true) {
        this.throwIfCancelled(options.signal);
        const result = await reader.read();
        if (result.done) break;
        const chunk = result.value;
        this.throwIfCancelled(options.signal);
        await writable.write(chunk);
        saved += chunk.byteLength;
        options.onProgress?.(saved, asset.size);
      }

      await writable.close();

      if (saved !== asset.size) {
        throw new AppError(
          'integrity',
          'The saved file does not match the prepared file size.',
          {
            hint: 'The destination may be incomplete. Try saving again.',
            retryable: false,
          },
        );
      }
    } catch (error) {
      try {
        await reader?.cancel();
      } catch {
        // Ignore.
      }
      try {
        if (writable.abort) await writable.abort();
        else await writable.close();
      } catch {
        // Ignore; the partial destination file may exist.
      }
      if (options.signal?.aborted || isAbortError(error)) {
        throw new AppError('cancelled', 'Saving the file was cancelled.', {
          cause: error,
        });
      }
      if (error instanceof AppError) throw error;
      throw new AppError(
        'delivery-failed',
        'Writing the file to the selected location failed.',
        {
          hint: 'Check free disk space and folder permissions. The prepared file is still available.',
          cause: error,
          retryable: false,
        },
      );
    }

    return {
      method: 'file-system-access',
      fileName: handle.name,
      bytesWritten: saved,
    };
  }

  private throwIfCancelled(signal: AbortSignal | undefined): void {
    if (signal?.aborted) {
      throw new AppError('cancelled', 'Saving the file was cancelled.', {
        cause: signal.reason,
      });
    }
  }
}

function buildFileTypes(
  asset: StoredAsset,
): SaveFilePickerOptionsLike['types'] | undefined {
  if (!/^[\w.+-]+\/[\w.+-]+$/.test(asset.mimeType)) return undefined;
  const extension = /\.[a-z0-9]{1,8}$/i.exec(asset.name)?.[0];
  if (!extension) return undefined;
  return [
    {
      description: asset.mimeType,
      accept: { [asset.mimeType]: [extension.toLowerCase()] },
    },
  ];
}

function defaultTriggerDownload(url: string, fileName: string): void {
  if (typeof document === 'undefined') {
    throw new Error('No document is available.');
  }
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
