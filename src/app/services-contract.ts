import type { AppConfig } from '@/config/app-config';
import type { BrowserCapabilities } from '@/platform/browser-capabilities';
import type { NotificationStore } from '@/features/notifications/notification-store';
import type { SettingsStore } from '@/features/settings/settings-store';
import type { DownloadSession } from '@/features/downloader/download-session';
import type { StorageMaintenance } from '@/features/storage-maintenance';
import type { StorageQuotaManager } from '@/engines/storage/quota-manager';
import type { HistoryService } from '@/features/history/history-service';

export interface StorageUsageReport {
  readonly adapterKind: string;
  readonly temporaryBytes: number | null;
  readonly originUsedBytes: number | null;
  readonly quotaBytes: number | null;
}

export interface ClearResult {
  readonly deleted: number;
  readonly failed: number;
}

export interface AppServices {
  readonly config: AppConfig;
  readonly capabilities: BrowserCapabilities;
  readonly settings: SettingsStore;
  readonly notifications: NotificationStore;
  readonly session: DownloadSession;
  readonly maintenance: StorageMaintenance;
  readonly quota: StorageQuotaManager;
  readonly history: HistoryService;
  readonly dispose: () => Promise<void>;
}
