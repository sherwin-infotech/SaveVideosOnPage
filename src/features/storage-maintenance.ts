import { systemClock, type Clock } from '@/shared/lib/async';
import { sweepExpiredAssets } from '@/engines/storage/lifecycle';
import type { AssetLifecycle } from '@/engines/storage/lifecycle';
import type { StorageBackendFactory } from '@/engines/storage/storage-factory';
import type { StorageQuotaManager, QuotaSnapshot } from '@/engines/storage/quota-manager';
import type {
  ClearResult,
  StorageUsageReport,
} from '@/app/services-contract';

export class StorageMaintenance {
  private readonly factory: StorageBackendFactory;
  private readonly lifecycle: AssetLifecycle;
  private readonly quota: StorageQuotaManager;
  private readonly ttlMs: number;
  private readonly clock: Clock;

  constructor(options: {
    readonly factory: StorageBackendFactory;
    readonly lifecycle: AssetLifecycle;
    readonly quota: StorageQuotaManager;
    readonly ttlMs: number;
    readonly clock?: Clock;
  }) {
    this.factory = options.factory;
    this.lifecycle = options.lifecycle;
    this.quota = options.quota;
    this.ttlMs = options.ttlMs;
    this.clock = options.clock ?? systemClock;
  }

  async usage(): Promise<{ reports: readonly StorageUsageReport[]; quota: QuotaSnapshot }> {
    const adapters = await this.factory.createAllAvailable();
    const reports: StorageUsageReport[] = [];
    for (const adapter of adapters) {
      try {
        const usage = await adapter.usage();
        reports.push({
          adapterKind: adapter.kind,
          temporaryBytes: usage.temporaryBytes,
          originUsedBytes: usage.originUsedBytes,
          quotaBytes: usage.quotaBytes,
        });
      } catch {
        reports.push({
          adapterKind: adapter.kind,
          temporaryBytes: null,
          originUsedBytes: null,
          quotaBytes: null,
        });
      }
    }
    return { reports, quota: await this.quota.snapshot() };
  }

  /** Removes temporary assets older than the configured TTL. */
  async sweepExpired(): Promise<{ deleted: number; failed: number }> {
    const adapters = await this.factory.createAllAvailable();
    const result = await sweepExpiredAssets(adapters, this.ttlMs, this.clock);
    return { deleted: result.deleted.length, failed: result.failed };
  }

  /** Deletes every temporary asset in this browser (user-initiated cleanup). */
  async clearTemporary(): Promise<ClearResult> {
    await this.lifecycle.releaseAll();
    const adapters = await this.factory.createAllAvailable();
    let deleted = 0;
    let failed = 0;
    for (const adapter of adapters) {
      try {
        const assets = await adapter.list();
        for (const asset of assets) {
          try {
            await adapter.delete(asset.id);
            deleted += 1;
          } catch {
            failed += 1;
          }
        }
      } catch {
        failed += 1;
      }
    }
    return { deleted, failed };
  }

  async requestPersistence(): Promise<'granted' | 'denied' | 'unsupported'> {
    return this.quota.requestPersistence();
  }
}
