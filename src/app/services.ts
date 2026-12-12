import { loadConfig } from '@/config/app-config';
import { detectBrowserCapabilities } from '@/platform/browser-capabilities';
import { HttpMediaInspector } from '@/engines/inspection/inspector';
import { HttpInstagramAdapter } from '@/engines/instagram/adapter';
import { createDefaultProcessingRegistry } from '@/engines/processing/registry';
import { StorageBackendFactory } from '@/engines/storage/storage-factory';
import { StorageQuotaManager } from '@/engines/storage/quota-manager';
import { AssetLifecycle } from '@/engines/storage/lifecycle';
import { HttpDirectFetcher } from '@/engines/download/direct-fetcher';
import { StreamingDownloadOrchestrator } from '@/engines/download/orchestrator';
import { DownloadDeliveryService } from '@/engines/download/delivery';
import { BlobUrlRegistry, type ObjectUrlApi } from '@/engines/playback/blob-url-registry';
import type {
  FilePickerWindow,
  StorageManagerLike,
} from '@/engines/storage/file-system-types';
import { HistoryService } from '@/features/history/history-service';
import { SettingsStore, type StorageLike } from '@/features/settings/settings-store';
import {
  createBrowserThemeAdapter,
  createNoopThemeAdapter,
} from '@/features/settings/browser-theme';
import { NotificationStore } from '@/features/notifications/notification-store';
import { DownloadSession } from '@/features/downloader/download-session';
import { StorageMaintenance } from '@/features/storage-maintenance';
import { systemClock } from '@/shared/lib/async';
import type { AppServices } from './services-contract';

/**
 * Composition root.
 *
 * Everything is wired explicitly here; engines receive their dependencies and
 * stay independently testable. No module reaches into another engine's
 * internals.
 */
export function createAppServices(): AppServices {
  const config = loadConfig();
  const capabilities = detectBrowserCapabilities();

  const policy = {
    allowHttpHosts: config.allowHttpHosts,
    maxLength: 4096,
  };

  const inspector = new HttpMediaInspector({
    policy,
    timeoutMs: config.inspectionTimeoutMs,
    clock: systemClock,
    canPlayType: capabilities.canPlayType,
  });

  const instagram = new HttpInstagramAdapter({
    inspector,
    policy,
    timeoutMs: config.inspectionTimeoutMs,
    clock: systemClock,
  });

  const registry = createDefaultProcessingRegistry({
    webAssembly: capabilities.webAssembly,
    sharedArrayBuffer: capabilities.sharedArrayBuffer,
    crossOriginIsolated: capabilities.crossOriginIsolated,
  });

  const storageManager = readStorageManager();
  const idbFactory = typeof indexedDB === 'undefined' ? null : indexedDB;

  const estimate = storageManager?.estimate
    ? () => storageManager.estimate?.() ?? Promise.resolve(null)
    : undefined;

  const storageFactory = new StorageBackendFactory({
    capabilities,
    memoryLimitBytes: config.memoryFallbackLimitBytes,
    idbChunkSizeBytes: config.idbChunkSizeBytes,
    clock: systemClock,
    ...(estimate ? { estimate } : {}),
    ...(storageManager?.getDirectory
      ? {
          getOpfsRoot: () => {
            if (!storageManager.getDirectory) {
              return Promise.reject(new Error('OPFS is unavailable.'));
            }
            return storageManager.getDirectory();
          },
        }
      : {}),
    ...(idbFactory ? { idbFactory } : {}),
    scope: globalThis as unknown as {
      navigator?: { storage?: StorageManagerLike };
      indexedDB?: IDBFactory;
    },
  });

  const quota = new StorageQuotaManager({
    ...(estimate ? { estimate } : {}),
    ...(storageManager?.persisted
      ? {
          checkPersisted: () => {
            if (!storageManager.persisted) return Promise.resolve(false);
            return storageManager.persisted();
          },
        }
      : {}),
    ...(storageManager?.persist
      ? {
          requestPersist: () => {
            if (!storageManager.persist) return Promise.resolve(false);
            return storageManager.persist();
          },
        }
      : {}),
  });

  const lifecycle = new AssetLifecycle(systemClock);

  const fetcher = new HttpDirectFetcher();
  const orchestrator = new StreamingDownloadOrchestrator({ fetcher, clock: systemClock });

  const blobUrls = new BlobUrlRegistry({
    urlApi: createUrlApi(),
    revokeDelayMs: config.blobUrlRevokeDelayMs,
  });

  const pickerWindow = globalThis as unknown as FilePickerWindow;
  const pickFile =
    typeof pickerWindow.showSaveFilePicker === 'function'
      ? (options: Parameters<NonNullable<FilePickerWindow['showSaveFilePicker']>>[0]) => {
          const picker = pickerWindow.showSaveFilePicker;
          if (!picker) throw new Error('The file picker is unavailable.');
          return picker.call(globalThis, options);
        }
      : undefined;

  const delivery = new DownloadDeliveryService({
    createObjectUrl: (blob) => blobUrls.create(blob),
    revokeObjectUrl: (url) => blobUrls.revokeImmediately(url),
    ...(pickFile ? { pickFile } : {}),
    revokeDelayMs: config.blobUrlRevokeDelayMs,
    fileSystemThresholdBytes: 128 * 1024 * 1024,
  });

  const notifications = new NotificationStore();

  const settings = new SettingsStore({
    storage: safeLocalStorage(),
    theme: typeof window === 'undefined' ? createNoopThemeAdapter() : createBrowserThemeAdapter(),
  });

  const history = new HistoryService({
    ...(idbFactory ? { factory: idbFactory } : {}),
    limit: config.historyLimit,
    clock: systemClock,
  });

  const session = new DownloadSession({
    inspector,
    instagram,
    registry,
    storageFactory,
    quota,
    lifecycle,
    orchestrator,
    delivery,
    history,
    settings,
    notifications,
    capabilities,
    config,
    policy,
  });

  const maintenance = new StorageMaintenance({
    factory: storageFactory,
    lifecycle,
    quota,
    ttlMs: config.tempAssetTtlMs,
    clock: systemClock,
  });

  return {
    config,
    capabilities,
    settings,
    notifications,
    session,
    maintenance,
    quota,
    history,
    async dispose() {
      await session.dispose();
      settings.dispose();
      notifications.dispose();
      blobUrls.dispose();
    },
  };
}

function readStorageManager(): StorageManagerLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return navigator.storage as unknown as StorageManagerLike | undefined;
}

function createUrlApi(): ObjectUrlApi {
  return {
    createObjectURL(blob) {
      if (typeof URL.createObjectURL !== 'function') {
        throw new Error('Object URLs are unavailable in this environment.');
      }
      return URL.createObjectURL(blob);
    },
    revokeObjectURL(url) {
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    },
  };
}

function safeLocalStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const probe = '__savevideos_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}
