import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageBackendFactory } from '@/engines/storage/storage-factory';
import { StorageQuotaManager } from '@/engines/storage/quota-manager';
import { AssetLifecycle, sweepExpiredAssets } from '@/engines/storage/lifecycle';
import type { StorageAdapter, StoredAssetDescriptor } from '@/engines/storage/types';
import { createFakeOpfsRoot } from './helpers/fake-opfs';

function createFactory(overrides: {
  opfs?: boolean;
  indexedDb?: boolean;
  getOpfsRoot?: () => Promise<ReturnType<typeof createFakeOpfsRoot>>;
} = {}) {
  const root = createFakeOpfsRoot();
  return new StorageBackendFactory({
    capabilities: {
      opfs: overrides.opfs ?? true,
      indexedDb: overrides.indexedDb ?? false,
    },
    memoryLimitBytes: 1024,
    idbChunkSizeBytes: 2,
    idbFactory: new IDBFactory(),
    getOpfsRoot: overrides.getOpfsRoot ?? (async () => root),
  });
}

function descriptor(id: string, createdAt: number): StoredAssetDescriptor {
  return {
    id,
    name: `${id}.mp4`,
    mimeType: 'video/mp4',
    size: 10,
    createdAt,
    storageKind: 'memory',
  };
}

function fakeAdapter(
  assets: StoredAssetDescriptor[],
  options: { listFails?: boolean; deleteFails?: boolean } = {},
): StorageAdapter & { deleted: string[] } {
  const deleted: string[] = [];
  return {
    kind: 'memory',
    deleted,
    async isAvailable() {
      return true;
    },
    async begin() {
      throw new Error('not used');
    },
    async get() {
      return null;
    },
    async delete(id) {
      if (options.deleteFails) throw new Error('delete failed');
      deleted.push(id);
    },
    async list() {
      if (options.listFails) throw new Error('list failed');
      return assets;
    },
    async usage() {
      return { temporaryBytes: 0, originUsedBytes: null, quotaBytes: null };
    },
    async clear() {},
  };
}

describe('StorageBackendFactory', () => {
  it('selects OPFS first in auto mode', async () => {
    const factory = createFactory({ indexedDb: true });
    const selection = await factory.select('auto');
    expect(selection.adapter.kind).toBe('opfs');
    expect(selection.fellBack).toBe(false);
    expect(selection.notices).toHaveLength(0);
  });

  it('falls back to IndexedDB when OPFS cannot be opened', async () => {
    const factory = createFactory({
      indexedDb: true,
      getOpfsRoot: async () => {
        throw new Error('blocked');
      },
    });
    const selection = await factory.select('auto');
    expect(selection.adapter.kind).toBe('indexeddb');
    expect(selection.notices.join(' ')).toContain('OPFS');
  });

  it('uses limited memory when nothing else is available', async () => {
    const factory = createFactory({
      opfs: false,
      indexedDb: false,
    });
    const selection = await factory.select('auto');
    expect(selection.adapter.kind).toBe('memory');
    expect(selection.notices.join(' ')).toContain('in-memory fallback');
  });

  it('honours an explicit preference and reports fallback', async () => {
    const factory = createFactory({ indexedDb: false, opfs: false });
    const selection = await factory.select('indexeddb');
    expect(selection.adapter.kind).toBe('memory');
    expect(selection.fellBack).toBe(true);
    expect(selection.requested).toBe('indexeddb');
    expect(selection.notices.length).toBeGreaterThan(0);
  });

  it('lists only available backends for cleanup', async () => {
    const factory = createFactory({ opfs: true, indexedDb: true });
    const adapters = await factory.createAllAvailable();
    expect(adapters.map((adapter) => adapter.kind)).toEqual(['opfs', 'indexeddb']);
  });

  it('caches adapters by kind', () => {
    const factory = createFactory();
    expect(factory.create('memory')).toBe(factory.create('memory'));
  });

  it('refuses OPFS creation when unsupported', () => {
    const factory = createFactory({ opfs: false });
    expect(() => factory.create('opfs')).toThrow();
  });

  it('can create an IndexedDB adapter from a supplied factory', async () => {
    const factory = new StorageBackendFactory({
      capabilities: { opfs: false, indexedDb: true },
      memoryLimitBytes: 1024,
      idbChunkSizeBytes: 2,
      idbFactory: new IDBFactory(),
    });
    const adapter = factory.create('indexeddb');
    expect(await adapter.isAvailable()).toBe(true);
  });
});

describe('StorageQuotaManager', () => {
  it('reports supported quota and available bytes', async () => {
    const quota = new StorageQuotaManager({
      estimate: async () => ({ usage: 200, quota: 1_000 }),
      checkPersisted: async () => true,
    });
    const snapshot = await quota.snapshot();
    expect(snapshot).toMatchObject({
      supported: true,
      usageBytes: 200,
      quotaBytes: 1_000,
      availableBytes: 800,
      persisted: true,
    });
  });

  it('handles missing and failing estimates', async () => {
    expect((await new StorageQuotaManager({}).snapshot()).supported).toBe(false);
    const failing = new StorageQuotaManager({
      estimate: async () => {
        throw new Error('nope');
      },
      checkPersisted: async () => {
        throw new Error('nope');
      },
    });
    const snapshot = await failing.snapshot();
    expect(snapshot.supported).toBe(false);
    expect(snapshot.persisted).toBeNull();
  });

  it('rejects when the file would consume the safety reserve', async () => {
    const quota = new StorageQuotaManager({
      estimate: async () => ({ usage: 0, quota: 100 }),
      reserveBytes: 32,
    });
    await expect(quota.assertCapacity(80)).rejects.toMatchObject({
      code: 'storage-quota',
    });
    await expect(quota.assertCapacity(60)).resolves.toBeDefined();
  });

  it('allows unknown sizes and unknown quotas', async () => {
    const quota = new StorageQuotaManager({});
    await expect(quota.assertCapacity(999_999)).resolves.toBeDefined();
    await expect(quota.assertCapacity(null)).resolves.toBeDefined();
  });

  it('maps persistence requests honestly', async () => {
    expect(await new StorageQuotaManager({}).requestPersistence()).toBe('unsupported');
    expect(
      await new StorageQuotaManager({ requestPersist: async () => true }).requestPersistence(),
    ).toBe('granted');
    expect(
      await new StorageQuotaManager({ requestPersist: async () => false }).requestPersistence(),
    ).toBe('denied');
    expect(
      await new StorageQuotaManager({
        requestPersist: async () => {
          throw new Error('denied by policy');
        },
      }).requestPersistence(),
    ).toBe('unsupported');
  });
});

describe('sweepExpiredAssets', () => {
  const now = 10_000_000;
  const clock = { now: () => now };

  it('deletes only assets older than the TTL', async () => {
    const adapter = fakeAdapter([
      descriptor('old', now - 20_000),
      descriptor('fresh', now - 1_000),
    ]);
    const result = await sweepExpiredAssets([adapter], 10_000, clock);
    expect(adapter.deleted).toEqual(['old']);
    expect(result.deleted).toHaveLength(1);
    expect(result.failed).toBe(0);
  });

  it('counts list and delete failures without aborting', async () => {
    const listFail = fakeAdapter([], { listFails: true });
    const deleteFail = fakeAdapter([descriptor('old', 0)], { deleteFails: true });
    const result = await sweepExpiredAssets([listFail, deleteFail], 10, clock);
    expect(result.deleted).toHaveLength(0);
    expect(result.failed).toBe(2);
  });
});

describe('AssetLifecycle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('tracks and releases assets exactly once', async () => {
    const adapter = fakeAdapter([descriptor('a', 0)]);
    const lifecycle = new AssetLifecycle();
    lifecycle.track('a', adapter);
    expect(lifecycle.get('a')).not.toBeNull();
    expect(lifecycle.size).toBe(1);

    expect(await lifecycle.release('a')).toBe(true);
    expect(adapter.deleted).toEqual(['a']);
    expect(lifecycle.get('a')).toBeNull();
    expect(await lifecycle.release('a')).toBe(false);
  });

  it('releases every tracked asset and keeps cleanup best-effort', async () => {
    const good = fakeAdapter([descriptor('a', 0), descriptor('b', 0)]);
    const bad = fakeAdapter([descriptor('c', 0)], { deleteFails: true });
    const lifecycle = new AssetLifecycle();
    lifecycle.track('a', good);
    lifecycle.track('b', good);
    lifecycle.track('c', bad);

    expect(await lifecycle.releaseAll()).toBe(2);
    expect(lifecycle.size).toBe(0);
    expect(good.deleted).toEqual(['a', 'b']);
  });
});
