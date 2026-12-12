import { AppError } from '@/shared/lib/errors';
import { createId } from '@/shared/lib/id';
import { systemClock, type Clock } from '@/shared/lib/async';
import {
  streamFromFile,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type FileSystemWritableLike,
} from './file-system-types';
import type {
  AssetSource,
  EstimateStorage,
  StorageAdapter,
  StorageKind,
  StorageUsage,
  StorageWriteSession,
  StoredAsset,
  StoredAssetDescriptor,
} from './types';

const APP_DIRECTORY = 'savevideos-assets';
const META_SUFFIX = '.meta.json';
const BIN_SUFFIX = '.bin';
const ID_PATTERN = /^opfs-[a-zA-Z0-9-]+$/;

interface StoredMeta {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly createdAt: number;
}

interface OpfsOptions {
  readonly getRoot: () => Promise<FileSystemDirectoryHandleLike>;
  readonly clock?: Clock;
  readonly estimate?: EstimateStorage;
}

/**
 * OPFS adapter.
 *
 * A `.bin` file holds the bytes and a sidecar `.meta.json` is written only when
 * the session closes successfully. Presence of valid metadata is the definition
 * of a complete, downloadable asset.
 */
export class OpfsStorageAdapter implements StorageAdapter {
  readonly kind: StorageKind = 'opfs';
  private readonly getRoot: () => Promise<FileSystemDirectoryHandleLike>;
  private readonly clock: Clock;
  private readonly estimate: EstimateStorage | undefined;
  private directoryPromise: Promise<FileSystemDirectoryHandleLike> | null = null;

  constructor(options: OpfsOptions) {
    this.getRoot = options.getRoot;
    this.clock = options.clock ?? systemClock;
    this.estimate = options.estimate;
  }

  async isAvailable(): Promise<boolean> {
    try {
      await this.getDirectory();
      return true;
    } catch {
      return false;
    }
  }

  async begin(source: AssetSource): Promise<StorageWriteSession> {
    const directory = await this.getDirectory();
    const id = createId('opfs');
    const fileHandle = await directory.getFileHandle(`${id}${BIN_SUFFIX}`, {
      create: true,
    });
    const writable = await fileHandle.createWritable();
    return new OpfsWriteSession({
      id,
      directory,
      fileHandle,
      writable,
      source,
      clock: this.clock,
    });
  }

  async get(assetId: string): Promise<StoredAsset | null> {
    if (!ID_PATTERN.test(assetId)) return null;
    const directory = await this.getDirectory();
    const meta = await readMeta(directory, assetId);
    if (!meta) return null;
    try {
      const handle = await directory.getFileHandle(`${assetId}${BIN_SUFFIX}`);
      return makeAsset(meta, handle);
    } catch {
      return null;
    }
  }

  async delete(assetId: string): Promise<void> {
    if (!ID_PATTERN.test(assetId)) return;
    const directory = await this.getDirectory();
    await removeIfExists(directory, `${assetId}${BIN_SUFFIX}`);
    await removeIfExists(directory, `${assetId}${META_SUFFIX}`);
  }

  async list(): Promise<readonly StoredAssetDescriptor[]> {
    const directory = await this.getDirectory();
    const entries = await listDirectory(directory);
    const assets: StoredAssetDescriptor[] = [];

    for (const entry of entries) {
      if (!entry.name.endsWith(META_SUFFIX)) continue;
      const id = entry.name.slice(0, -META_SUFFIX.length);
      if (!ID_PATTERN.test(id)) continue;
      try {
        const meta = await readMeta(directory, id);
        if (!meta) continue;
        assets.push({
          id: meta.id,
          name: meta.name,
          mimeType: meta.mimeType,
          size: meta.size,
          createdAt: meta.createdAt,
          storageKind: 'opfs',
        });
      } catch {
        // A corrupt or half-written sidecar is ignored; cleanup will remove it.
      }
    }

    return assets.sort((a, b) => b.createdAt - a.createdAt);
  }

  async usage(): Promise<StorageUsage> {
    const assets = await this.list();
    const estimate = this.estimate ? await safeEstimate(this.estimate) : null;
    return {
      temporaryBytes: assets.reduce((sum, asset) => sum + asset.size, 0),
      originUsedBytes: estimate?.usage ?? null,
      quotaBytes: estimate?.quota ?? null,
    };
  }

  async clear(): Promise<void> {
    const directory = await this.getDirectory();
    const entries = await listDirectory(directory);
    for (const entry of entries) {
      if (!entry.name.endsWith(META_SUFFIX) && !entry.name.endsWith(BIN_SUFFIX)) continue;
      await removeIfExists(directory, entry.name);
    }
  }

  private getDirectory(): Promise<FileSystemDirectoryHandleLike> {
    if (!this.directoryPromise) {
      this.directoryPromise = this.getRoot().then((root) =>
        root.getDirectoryHandle(APP_DIRECTORY, { create: true }),
      );
      this.directoryPromise.catch(() => {
        this.directoryPromise = null;
      });
    }
    return this.directoryPromise;
  }
}

class OpfsWriteSession implements StorageWriteSession {
  readonly id: string;
  private readonly directory: FileSystemDirectoryHandleLike;
  private readonly fileHandle: FileSystemFileHandleLike;
  private readonly writable: FileSystemWritableLike;
  private readonly source: AssetSource;
  private readonly clock: Clock;
  private bytes = 0;
  private closed = false;

  constructor(options: {
    id: string;
    directory: FileSystemDirectoryHandleLike;
    fileHandle: FileSystemFileHandleLike;
    writable: FileSystemWritableLike;
    source: AssetSource;
    clock: Clock;
  }) {
    this.id = options.id;
    this.directory = options.directory;
    this.fileHandle = options.fileHandle;
    this.writable = options.writable;
    this.source = options.source;
    this.clock = options.clock;
  }

  get bytesWritten(): number {
    return this.bytes;
  }

  async write(chunk: Uint8Array): Promise<void> {
    this.assertOpen();
    if (chunk.byteLength === 0) return;
    await this.writable.write(chunk);
    this.bytes += chunk.byteLength;
  }

  async close(): Promise<StoredAsset> {
    this.assertOpen();
    this.closed = true;
    await this.writable.close();

    const file = await this.fileHandle.getFile();
    const meta: StoredMeta = {
      id: this.id,
      name: this.source.name,
      mimeType: this.source.mimeType,
      size: file.size,
      createdAt: this.clock.now(),
    };
    const metaHandle = await this.directory.getFileHandle(`${this.id}${META_SUFFIX}`, {
      create: true,
    });
    const metaWritable = await metaHandle.createWritable();
    await metaWritable.write(JSON.stringify(meta));
    await metaWritable.close();

    return makeAsset(meta, this.fileHandle);
  }

  async abort(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.writable.abort) {
        await this.writable.abort();
      } else {
        await this.writable.close();
      }
    } catch {
      // The partial file is removed below regardless.
    }
    await removeIfExists(this.directory, `${this.id}${BIN_SUFFIX}`);
    await removeIfExists(this.directory, `${this.id}${META_SUFFIX}`);
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new AppError('storage-write', 'This OPFS storage session is already closed.');
    }
  }
}

function makeAsset(meta: StoredMeta, handle: FileSystemFileHandleLike): StoredAsset {
  return {
    id: meta.id,
    name: meta.name,
    mimeType: meta.mimeType,
    size: meta.size,
    createdAt: meta.createdAt,
    storageKind: 'opfs',
    getFile: () => handle.getFile(),
    createReadStream: async () => streamFromFile(await handle.getFile()),
  };
}

async function readMeta(
  directory: FileSystemDirectoryHandleLike,
  id: string,
): Promise<StoredMeta | null> {
  try {
    const handle = await directory.getFileHandle(`${id}${META_SUFFIX}`);
    const file = await handle.getFile();
    const parsed: unknown = JSON.parse(await file.text());
    return isStoredMeta(parsed, id) ? parsed : null;
  } catch {
    return null;
  }
}

function isStoredMeta(value: unknown, expectedId: string): value is StoredMeta {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<StoredMeta>;
  return (
    candidate.id === expectedId &&
    typeof candidate.name === 'string' &&
    candidate.name.length > 0 &&
    typeof candidate.mimeType === 'string' &&
    typeof candidate.size === 'number' &&
    Number.isFinite(candidate.size) &&
    candidate.size >= 0 &&
    typeof candidate.createdAt === 'number' &&
    Number.isFinite(candidate.createdAt)
  );
}

async function listDirectory(
  directory: FileSystemDirectoryHandleLike,
): Promise<Array<{ name: string; handle: FileSystemFileHandleLike | FileSystemDirectoryHandleLike }>> {
  const entries: Array<{
    name: string;
    handle: FileSystemFileHandleLike | FileSystemDirectoryHandleLike;
  }> = [];

  if (typeof directory.entries === 'function') {
    for await (const [name, handle] of directory.entries()) {
      entries.push({ name, handle });
    }
    return entries;
  }

  if (typeof directory.values === 'function') {
    for await (const handle of directory.values()) {
      entries.push({ name: handle.name, handle });
    }
    return entries;
  }

  throw new AppError(
    'storage-unavailable',
    'This browser does not expose OPFS directory enumeration.',
    { hint: 'SaveVideos falls back to IndexedDB when OPFS cannot be inspected.' },
  );
}

async function removeIfExists(
  directory: FileSystemDirectoryHandleLike,
  name: string,
): Promise<void> {
  try {
    await directory.removeEntry(name);
  } catch {
    // Missing entries are already in the desired state.
  }
}

async function safeEstimate(
  estimate: EstimateStorage,
): Promise<{ usage?: number; quota?: number } | null> {
  try {
    return await estimate();
  } catch {
    return null;
  }
}
