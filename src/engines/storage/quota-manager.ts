import { AppError } from '@/shared/lib/errors';
import type { EstimateStorage } from './types';

export interface QuotaSnapshot {
  readonly supported: boolean;
  readonly usageBytes: number | null;
  readonly quotaBytes: number | null;
  readonly availableBytes: number | null;
  readonly persisted: boolean | null;
}

const DEFAULT_RESERVE_BYTES = 32 * 1024 * 1024;

/**
 * Checks free space before buffering and maps quota failures to actionable
 * errors. Browser estimates are advisory; write errors are still handled.
 */
export class StorageQuotaManager {
  private readonly estimate: EstimateStorage | undefined;
  private readonly checkPersisted: (() => Promise<boolean>) | undefined;
  private readonly requestPersist: (() => Promise<boolean>) | undefined;
  private readonly reserveBytes: number;

  constructor(options: {
    readonly estimate?: EstimateStorage;
    readonly checkPersisted?: () => Promise<boolean>;
    readonly requestPersist?: () => Promise<boolean>;
    readonly reserveBytes?: number;
  }) {
    this.estimate = options.estimate;
    this.checkPersisted = options.checkPersisted;
    this.requestPersist = options.requestPersist;
    this.reserveBytes = options.reserveBytes ?? DEFAULT_RESERVE_BYTES;
  }

  async snapshot(): Promise<QuotaSnapshot> {
    const estimate = await this.readEstimate();
    const usage = finiteOrNull(estimate?.usage);
    const quota = finiteOrNull(estimate?.quota);
    const available = usage !== null && quota !== null ? Math.max(0, quota - usage) : null;
    const persisted = await this.readPersisted();

    return {
      supported: estimate !== null,
      usageBytes: usage,
      quotaBytes: quota,
      availableBytes: available,
      persisted,
    };
  }

  async assertCapacity(requiredBytes: number | null): Promise<QuotaSnapshot> {
    const snapshot = await this.snapshot();
    if (requiredBytes === null || requiredBytes <= 0) return snapshot;
    if (snapshot.availableBytes === null) return snapshot;
    if (requiredBytes + this.reserveBytes > snapshot.availableBytes) {
      throw new AppError(
        'storage-quota',
        `This file needs about ${formatMiB(requiredBytes)}, but only ${formatMiB(
          snapshot.availableBytes,
        )} of browser storage is available.`,
        {
          hint: 'Free space in this browser, clear SaveVideos temporary storage, or choose a smaller file. No data was kept.',
          retryable: false,
        },
      );
    }
    return snapshot;
  }

  async requestPersistence(): Promise<'granted' | 'denied' | 'unsupported'> {
    if (!this.requestPersist) return 'unsupported';
    try {
      return (await this.requestPersist()) ? 'granted' : 'denied';
    } catch {
      return 'unsupported';
    }
  }

  private async readEstimate(): Promise<{ usage?: number; quota?: number } | null> {
    if (!this.estimate) return null;
    try {
      return await this.estimate();
    } catch {
      return null;
    }
  }

  private async readPersisted(): Promise<boolean | null> {
    if (!this.checkPersisted) return null;
    try {
      return await this.checkPersisted();
    } catch {
      return null;
    }
  }
}

function finiteOrNull(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}
