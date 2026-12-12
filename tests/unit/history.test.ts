import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  HistoryService,
  IndexedDbHistoryRepository,
  MemoryHistoryRepository,
} from '@/features/history/history-service';

const clock = { now: () => 1_000 };

function createHistory(limit = 3) {
  return new HistoryService({
    factory: new IDBFactory(),
    limit,
    clock,
    dbName: `savevideos-history-${Math.random().toString(36).slice(2)}`,
  });
}

describe('HistoryService', () => {
  it('records, lists and removes entries with metadata only', async () => {
    const history = createHistory();
    const entry = await history.recordCompleted({
      host: 'cdn.example.com',
      fileName: 'clip.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 2048,
      method: 'browser-download',
    });

    expect(entry.completedAt).toBe(1_000);
    expect(JSON.stringify(entry)).not.toContain('http');

    const list = await history.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      host: 'cdn.example.com',
      fileName: 'clip.mp4',
      sizeBytes: 2048,
      method: 'browser-download',
    });

    await history.remove(entry.id);
    expect(await history.list()).toHaveLength(0);
  });

  it('prunes the oldest entries beyond the limit', async () => {
    let now = 0;
    const history = new HistoryService({
      factory: new IDBFactory(),
      limit: 2,
      clock: { now: () => (now += 1) },
      dbName: `savevideos-history-${Math.random().toString(36).slice(2)}`,
    });

    for (const fileName of ['a.mp4', 'b.mp4', 'c.mp4']) {
      await history.recordCompleted({
        host: 'example.com',
        fileName,
        mimeType: 'video/mp4',
        sizeBytes: 1,
        method: 'browser-download',
      });
    }

    const list = await history.list();
    expect(list.map((entry) => entry.fileName)).toEqual(['c.mp4', 'b.mp4']);
  });

  it('clears all entries', async () => {
    const history = createHistory();
    await history.recordCompleted({
      host: 'example.com',
      fileName: 'a.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 1,
      method: 'file-system-access',
    });
    await history.clear();
    expect(await history.list()).toHaveLength(0);
  });

  it('falls back to memory when IndexedDB is unavailable', async () => {
    const brokenFactory = {
      open() {
        throw new Error('IndexedDB is blocked');
      },
    } as unknown as IDBFactory;
    const history = new HistoryService({ factory: brokenFactory, limit: 10, clock });

    await history.recordCompleted({
      host: 'example.com',
      fileName: 'a.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 1,
      method: 'browser-download',
    });
    expect(await history.list()).toHaveLength(1);
    expect(history.isPersistent).toBe(false);

    await history.clear();
    expect(await history.list()).toHaveLength(0);
  });

  it('supports an explicit memory repository', async () => {
    const repository = new MemoryHistoryRepository();
    await repository.add({
      id: 'one',
      host: 'example.com',
      fileName: 'a.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 2,
      method: 'browser-download',
      completedAt: 5,
    });
    expect(await repository.list()).toHaveLength(1);
    await repository.remove('one');
    expect(await repository.list()).toHaveLength(0);
  });

  it('ignores corrupted records when listing', async () => {
    const factory = new IDBFactory();
    const dbName = `savevideos-history-${Math.random().toString(36).slice(2)}`;
    const repository = new IndexedDbHistoryRepository(factory, dbName);

    await repository.add({
      id: 'valid',
      host: 'example.com',
      fileName: 'a.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 1,
      method: 'browser-download',
      completedAt: 10,
    });

    // Insert a malformed record directly.
    const request = factory.open(dbName, 1);
    await new Promise<void>((resolve, reject) => {
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('history', 'readwrite');
        tx.objectStore('history').put({ id: 'bad' });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });

    const list = await repository.list();
    expect(list.map((entry) => entry.id)).toEqual(['valid']);
  });
});
