import { systemClock, type Clock } from '@/shared/lib/async';
import type { StorageAdapter, StoredAssetDescriptor } from './types';

export interface SweepResult {
  readonly deleted: readonly StoredAssetDescriptor[];
  readonly failed: number;
}

/**
 * Startup cleanup for abandoned temporary assets.
 *
 * Assets younger than the TTL are left alone because another tab may still be
 * writing them. This is deliberately conservative; immediate cross-tab
 * coordination is an M1 concern.
 */
export async function sweepExpiredAssets(
  adapters: readonly StorageAdapter[],
  ttlMs: number,
  clock: Clock = systemClock,
): Promise<SweepResult> {
  const cutoff = clock.now() - ttlMs;
  const deleted: StoredAssetDescriptor[] = [];
  let failed = 0;

  for (const adapter of adapters) {
    let assets: readonly StoredAssetDescriptor[];
    try {
      assets = await adapter.list();
    } catch {
      failed += 1;
      continue;
    }

    for (const asset of assets) {
      if (asset.createdAt > cutoff) continue;
      try {
        await adapter.delete(asset.id);
        deleted.push(asset);
      } catch {
        failed += 1;
      }
    }
  }

  return { deleted, failed };
}

export interface TrackedAsset {
  readonly assetId: string;
  readonly adapter: StorageAdapter;
  readonly createdAt: number;
}

/** In-session ownership of temporary assets; guarantees cleanup on cancel/teardown. */
export class AssetLifecycle {
  private readonly tracked = new Map<string, TrackedAsset>();
  private readonly clock: Clock;

  constructor(clock: Clock = systemClock) {
    this.clock = clock;
  }

  track(assetId: string, adapter: StorageAdapter): void {
    this.tracked.set(assetId, {
      assetId,
      adapter,
      createdAt: this.clock.now(),
    });
  }

  get(assetId: string): TrackedAsset | null {
    return this.tracked.get(assetId) ?? null;
  }

  async release(assetId: string): Promise<boolean> {
    const entry = this.tracked.get(assetId);
    if (!entry) return false;
    try {
      await entry.adapter.delete(assetId);
      return true;
    } finally {
      this.tracked.delete(assetId);
    }
  }

  async releaseAll(): Promise<number> {
    let released = 0;
    const entries = [...this.tracked.values()];
    for (const entry of entries) {
      try {
        await entry.adapter.delete(entry.assetId);
        released += 1;
      } catch {
        // Best-effort cleanup; startup sweep catches leftovers.
      } finally {
        this.tracked.delete(entry.assetId);
      }
    }
    return released;
  }

  get size(): number {
    return this.tracked.size;
  }
}
