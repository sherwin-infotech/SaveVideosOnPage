import { AppError, toAppError, type AppErrorInfo } from '@/shared/lib/errors';
import { Store } from '@/shared/lib/store';
import { CancellationManager } from '@/engines/download/cancellation';
import type {
  DownloadOrchestrator,
  DownloadProgress,
} from '@/engines/download/types';
import type { DeliveryMode } from '@/engines/download/delivery';
import type { MediaInspection, MediaInspector } from '@/engines/inspection/types';
import type { UrlPolicyOptions } from '@/engines/inspection/url-policy';
import { validateRedirectedUrl } from '@/engines/inspection/url-policy';
import type { InstagramAdapter } from '@/engines/instagram/adapter';
import { instagramStatusLabel } from '@/engines/instagram/types';
import { parseInstagramUrl } from '@/engines/instagram/url';
import {
  decideProcessing,
  type ProcessingCapabilityRegistry,
} from '@/engines/processing/registry';
import type { AssetLifecycle } from '@/engines/storage/lifecycle';
import type { StorageQuotaManager } from '@/engines/storage/quota-manager';
import type { StorageBackendFactory } from '@/engines/storage/storage-factory';
import type { StoredAsset } from '@/engines/storage/types';
import type { BrowserCapabilities } from '@/platform/browser-capabilities';
import type { AppConfig } from '@/config/app-config';
import type { HistoryService } from '@/features/history/history-service';
import type { NotificationStore } from '@/features/notifications/notification-store';
import type { SettingsStore } from '@/features/settings/settings-store';
import type { DownloadDeliveryService } from '@/engines/download/delivery';
import {
  INITIAL_DOWNLOADER_STATE,
  canCancel,
  isBusyPhase,
  type DownloaderAction,
  type DownloaderState,
  downloaderReducer,
} from './download-session-state';

/** Files at or below this size are handed to the browser immediately. */
const INSTAGRAM_AUTO_DELIVER_BYTES = 32 * 1024 * 1024;

export interface DownloadSessionDependencies {
  readonly inspector: MediaInspector;
  readonly instagram: InstagramAdapter;
  readonly registry: ProcessingCapabilityRegistry;
  readonly storageFactory: StorageBackendFactory;
  readonly quota: StorageQuotaManager;
  readonly lifecycle: AssetLifecycle;
  readonly orchestrator: DownloadOrchestrator;
  readonly delivery: DownloadDeliveryService;
  readonly history: HistoryService;
  readonly settings: SettingsStore;
  readonly notifications: NotificationStore;
  readonly capabilities: BrowserCapabilities;
  readonly config: AppConfig;
  readonly policy: UrlPolicyOptions;
}

/**
 * The single owner of a downloader workspace session.
 *
 * State lives outside React so inspection and buffering continue while the user
 * visits History or Settings. React subscribes via `useSyncExternalStore`.
 */
export class DownloadSession extends Store<DownloaderState> {
  private readonly deps: DownloadSessionDependencies;
  private operationId = 0;
  private cancellation: CancellationManager | null = null;
  private currentAsset: StoredAsset | null = null;

  constructor(deps: DownloadSessionDependencies, initialState = INITIAL_DOWNLOADER_STATE) {
    super(initialState);
    this.deps = deps;
  }

  async inspect(rawUrl: string): Promise<void> {
    const trimmed = rawUrl.trim();
    await this.releaseCurrentAsset();

    this.operationId += 1;
    const operation = this.operationId;
    this.cancellation?.cancel('Superseded by a new inspection.');
    const cancellation = new CancellationManager();
    this.cancellation = cancellation;

    this.dispatch({ type: 'inspect/start', url: trimmed });

    try {
      const instagramTarget = parseInstagramUrl(trimmed);
      if (instagramTarget) {
        const instagram = await this.deps.instagram.inspect(instagramTarget, {
          signal: cancellation.signal,
        });
        if (operation !== this.operationId) return;

        this.dispatch({ type: 'inspect/instagram', instagram });
        if (instagram.status === 'ok' || instagram.status === 'partial') {
          this.deps.notifications.push({
            variant: 'success',
            title: 'Instagram media found',
            message:
              instagram.status === 'partial'
                ? 'Some Instagram resources are readable in this browser. Unreadable items have no download control.'
                : 'The video thumbnail and readable media are available below.',
          });
        } else {
          this.deps.notifications.push({
            variant: instagram.status === 'not-found' ? 'warning' : 'info',
            title: instagramStatusLabel(instagram.status),
            message: instagram.reason ?? 'Instagram did not expose readable media to this browser.',
          });
        }
        return;
      }

      const inspection = await this.deps.inspector.inspect(trimmed, {
        signal: cancellation.signal,
      });
      if (operation !== this.operationId) return;

      const decision = decideProcessing(inspection, this.deps.registry);
      const autoPrepare =
        this.deps.settings.getSnapshot().autoPrepare && decision.mode === 'direct';

      this.dispatch({
        type: 'inspect/success',
        inspection,
        decision,
        autoPrepare,
      });

      if (decision.mode === 'unsupported') {
        this.deps.notifications.push({
          variant: 'error',
          title: 'Source not supported',
          message: decision.reason ?? 'No processing path is available for this source.',
        });
        return;
      }

      if (decision.mode === 'preview-only') {
        this.deps.notifications.push({
          variant: 'info',
          title: 'Preview only',
          message:
            decision.reason ??
            'The browser can play this source, but its bytes cannot be read for a download.',
        });
        return;
      }

      if (autoPrepare && decision.canPrepare) {
        await this.prepareInternal(operation, inspection, cancellation);
      }
    } catch (error) {
      if (operation !== this.operationId) return;
      const appError = toAppError(error);
      if (appError.code === 'cancelled') return;
      const info = appError.toInfo();
      this.dispatch({ type: 'inspect/failure', error: info });
      this.notifyError(info);
    } finally {
      if (this.cancellation === cancellation) this.cancellation = null;
    }
  }

  /** Manual preparation for users who disabled automatic preparation. */
  async startPreparation(): Promise<void> {
    const state = this.getSnapshot();
    if (state.instagram && !state.instagramAssetId) return;
    if (!state.inspection || state.decision?.mode !== 'direct') return;
    if (state.phase !== 'preview-ready' && state.phase !== 'failed') return;

    await this.releaseCurrentAsset();
    this.operationId += 1;
    const operation = this.operationId;
    this.cancellation?.cancel('Superseded by a new preparation.');
    const cancellation = new CancellationManager();
    this.cancellation = cancellation;

    this.dispatch({ type: 'prepare/start' });

    try {
      await this.prepareInternal(
        operation,
        state.inspection,
        cancellation,
      );
    } finally {
      if (this.cancellation === cancellation) this.cancellation = null;
    }
  }

  /** Delivers the prepared file to the device. */
  async download(mode: DeliveryMode = 'auto'): Promise<void> {
    const state = this.getSnapshot();
    const asset = this.currentAsset;
    if (!asset || !state.prepared) return;
    if (state.phase !== 'ready' && state.phase !== 'failed') return;

    this.operationId += 1;
    const operation = this.operationId;
    this.cancellation?.cancel('Superseded by a new download.');
    const cancellation = new CancellationManager();
    this.cancellation = cancellation;

    this.dispatch({ type: 'download/start' });

    try {
      const result = await this.deps.delivery.deliver(asset, {
        mode,
        signal: cancellation.signal,
        onProgress: (savedBytes, totalBytes) => {
          if (operation !== this.operationId) return;
          this.dispatch({
            type: 'download/progress',
            savedBytes,
            totalBytes,
          });
        },
      });
      if (operation !== this.operationId) return;

      const inspection = state.inspection;
      const prepared = state.prepared;

      this.currentAsset = null;
      try {
        await this.deps.lifecycle.release(asset.id);
      } catch {
        // Startup sweep removes leftovers.
      }
      this.dispatch({ type: 'download/success', method: result.method });

      if (
        inspection &&
        prepared &&
        this.deps.settings.getSnapshot().recordHistory
      ) {
        try {
          await this.deps.history.recordCompleted({
            host: inspection.host,
            fileName: prepared.fileName,
            mimeType: prepared.mimeType,
            sizeBytes: prepared.size,
            method: result.method,
          });
        } catch {
          this.deps.notifications.push({
            variant: 'warning',
            title: 'Download history unavailable',
            message: 'The file succeeded, but its history entry could not be saved.',
          });
        }
      }

      this.deps.notifications.push({
        variant: 'success',
        title:
          result.method === 'file-system-access'
            ? 'File saved'
            : 'Download started',
        message:
          result.method === 'file-system-access'
            ? `${result.fileName} was written to the location you chose.`
            : `${result.fileName} was handed to your browser's download manager.`,
      });
    } catch (error) {
      if (operation !== this.operationId) return;
      const appError = toAppError(error);
      if (appError.code === 'cancelled') return;
      const info = appError.toInfo();
      this.dispatch({ type: 'download/failure', error: info });
      this.notifyError(info);
    } finally {
      if (this.cancellation === cancellation) this.cancellation = null;
    }
  }

  /**
   * Prepares one Instagram resource (video, image or poster) and, for small
   * files, hands it to the browser download manager. Larger files stop at
   * `ready` so the user's next click is a fresh gesture for File System Access.
   */
  async downloadInstagramAsset(assetId: string, mode: DeliveryMode = 'auto'): Promise<void> {
    const state = this.getSnapshot();
    const item = state.instagram?.items.find((entry) => entry.asset.id === assetId);
    if (!item) return;
    if (!item.inspection || !item.inspection.accessible) {
      this.deps.notifications.push({
        variant: 'warning',
        title: 'This Instagram resource is not readable',
        message:
          item.error?.message ??
          'Instagram did not allow this browser to read the bytes. Preview may work, but a downloadable file cannot be prepared.',
      });
      return;
    }
    if (isBusyPhase(state.phase)) return;

    await this.releaseCurrentAsset();
    this.operationId += 1;
    const operation = this.operationId;
    this.cancellation?.cancel('Superseded by a new Instagram download.');
    const cancellation = new CancellationManager();
    this.cancellation = cancellation;

    this.dispatch({ type: 'instagram/select', assetId });
    this.dispatch({ type: 'prepare/start' });

    try {
      await this.prepareInternal(operation, item.inspection, cancellation);
      if (operation !== this.operationId) return;
      if (this.getSnapshot().phase !== 'ready') return;

      const size = item.inspection.contentLength;
      if (size !== null && size <= INSTAGRAM_AUTO_DELIVER_BYTES && mode !== 'file-system-access') {
        await this.download('browser');
        return;
      }

      this.deps.notifications.push({
        variant: 'info',
        title: 'Prepared — save it now',
        message:
          'Large files stop before saving so your browser can ask where to put them. Press Download to choose a location.',
      });
    } finally {
      if (this.cancellation === cancellation) this.cancellation = null;
    }
  }

  /** Cancels inspection, buffering, preparation or delivery. */
  async cancel(): Promise<void> {
    const state = this.getSnapshot();
    if (!canCancel(state)) return;

    this.operationId += 1;
    this.cancellation?.cancel('Cancelled by the user.');
    this.cancellation = null;
    await this.releaseCurrentAsset();
    this.dispatch({ type: 'cancel' });
    this.deps.notifications.push({
      variant: 'info',
      title: 'Cancelled',
      message: 'Temporary media for this operation was removed.',
    });
  }

  /** Discards the prepared asset and returns to an empty workspace. */
  async reset(): Promise<void> {
    this.operationId += 1;
    this.cancellation?.cancel('Workspace reset.');
    this.cancellation = null;
    await this.releaseCurrentAsset();
    this.dispatch({ type: 'reset' });
  }

  dismissError(): void {
    this.dispatch({ type: 'error/clear' });
  }

  async dispose(): Promise<void> {
    this.operationId += 1;
    this.cancellation?.cancel('The workspace was disposed.');
    this.cancellation = null;
    await this.releaseCurrentAsset();
  }

  private async prepareInternal(
    operation: number,
    inspection: MediaInspection,
    cancellation: CancellationManager,
  ): Promise<void> {
    try {
      if (!this.deps.capabilities.responseStreaming) {
        throw new AppError(
          'unsupported-media',
          'This browser cannot stream response bodies, which is required to prepare a file without loading it into memory.',
          { hint: 'Use a current version of Chrome, Edge, Firefox or Safari.' },
        );
      }

      const preference = this.deps.settings.getSnapshot().storagePreference;
      const selection = await this.deps.storageFactory.select(preference);
      if (operation !== this.operationId) return;

      this.dispatch({
        type: 'prepare/storage',
        storage: {
          kind: selection.adapter.kind,
          fellBack: selection.fellBack,
          notices: selection.notices,
        },
      });
      for (const notice of selection.notices) {
        this.dispatch({ type: 'notice', message: notice });
      }

      const memoryLimit = this.deps.config.memoryFallbackLimitBytes;
      if (
        selection.adapter.kind === 'memory' &&
        inspection.contentLength !== null &&
        inspection.contentLength > memoryLimit
      ) {
        throw new AppError(
          'storage-quota',
          `Only the in-memory fallback is available, and this file is larger than its ${Math.round(
            memoryLimit / (1024 * 1024),
          )} MB limit.`,
          {
            hint: 'Use a browser with OPFS or IndexedDB enabled, or choose a smaller file.',
            retryable: false,
          },
        );
      }

      await this.deps.quota.assertCapacity(inspection.contentLength);
      if (operation !== this.operationId) return;

      const result = await this.deps.orchestrator.start({
        source: {
          url: inspection.finalUrl,
          fileName: inspection.fileName,
          mimeType: inspection.mime.mimeType ?? 'application/octet-stream',
          expectedBytes: inspection.contentLength,
          acceptRanges: inspection.acceptRanges,
        },
        storage: selection.adapter,
        signal: cancellation.signal,
        hooks: this.createHooks(operation),
        maxBytes: this.deps.config.maxBufferBytes,
        retryPolicy: this.deps.config.retry,
        assertFinalUrl: (finalUrl) =>
          this.assertSafeFinalUrl(inspection, finalUrl),
      });

      if (operation !== this.operationId) {
        try {
          await selection.adapter.delete(result.asset.id);
        } catch {
          // Startup sweep removes leftovers.
        }
        return;
      }

      this.deps.lifecycle.track(result.asset.id, selection.adapter);
      this.currentAsset = result.asset;

      this.dispatch({
        type: 'prepare/ready',
        prepared: {
          assetId: result.asset.id,
          fileName: result.asset.name,
          mimeType: result.asset.mimeType,
          size: result.asset.size,
          storageKind: result.asset.storageKind,
        },
        totalBytes: result.totalBytes,
      });
      for (const warning of result.warnings) {
        this.dispatch({ type: 'notice', message: warning });
      }

      if (selection.adapter.kind === 'memory') {
        this.deps.notifications.push({
          variant: 'warning',
          title: 'Using limited memory storage',
          message:
            'Temporary media is held in this tab only. Large files require OPFS or IndexedDB.',
        });
      }
    } catch (error) {
      if (operation !== this.operationId) return;
      const appError = toAppError(error);
      if (appError.code === 'cancelled') return;
      const info = appError.toInfo();
      this.dispatch({ type: 'prepare/failure', error: info });
      this.notifyError(info);
    }
  }

  private createHooks(operation: number) {
    return {
      onProgress: (progress: DownloadProgress) => {
        if (operation !== this.operationId) return;
        this.dispatch({
          type: 'prepare/progress',
          receivedBytes: progress.receivedBytes,
          totalBytes: progress.totalBytes,
          percent: progress.percent,
          rateBytesPerSecond: progress.rateBytesPerSecond,
          resumedFromBytes: progress.resumedFromBytes,
        });
      },
      onFinalizing: () => {
        if (operation !== this.operationId) return;
        this.dispatch({ type: 'prepare/finalizing' });
      },
      onNotice: (message: string) => {
        if (operation !== this.operationId) return;
        this.dispatch({ type: 'notice', message });
      },
    };
  }

  private assertSafeFinalUrl(inspection: MediaInspection, finalUrl: string): void {
    if (!finalUrl) return;
    const requested = new URL(inspection.requestedUrl);
    const result = validateRedirectedUrl(requested, finalUrl, this.deps.policy);
    if (!result.ok) {
      throw new AppError(
        'blocked-destination',
        `A redirect led to a blocked destination: ${result.issues
          .map((issue) => issue.message)
          .join(' ')}`,
        { hint: 'SaveVideos refuses to read bytes from local or private destinations.' },
      );
    }
  }

  private async releaseCurrentAsset(): Promise<void> {
    const asset = this.currentAsset;
    this.currentAsset = null;
    if (!asset) return;
    try {
      await this.deps.lifecycle.release(asset.id);
    } catch {
      // Startup sweep removes leftovers.
    }
  }

  private notifyError(info: AppErrorInfo): void {
    this.deps.notifications.push({
      variant: 'error',
      title: info.title,
      message: info.hint ? `${info.message} ${info.hint}` : info.message,
    });
  }

  private dispatch(action: DownloaderAction): void {
    this.update(downloaderReducer(this.getSnapshot(), action));
  }

  get busy(): boolean {
    return isBusyPhase(this.getSnapshot().phase);
  }

  /** Test-only visibility into storage handle ownership. */
  get hasPreparedAsset(): boolean {
    return this.currentAsset !== null;
  }
}
