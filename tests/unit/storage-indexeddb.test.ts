import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { IndexedDbStorageAdapter } from '@/engines/storage/indexeddb-storage';

// IDBKeyRange is a library global in fake-indexeddb when using its factory.
(globalThis as unknown as { IDBKeyRange?: typeof IDBKeyRange }).IDBKeyRange = IDBKeyRange;

function createAdapter(chunkSizeBytes = 2) {
  return new IndexedDbStorageAdapter({
    factory: new IDBFactory(),
    dbName: `savevideos-test-${Math.random().toString(36).slice(2)}`,
    chunkSizeBytes,
    estimate: async () => ({ usage: 30, quota: 300 }),
  });
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    total += value.byteLength;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return merged;
}

const SOURCE = { name: 'voice.mp3', mimeType: 'audio/mpeg', expectedBytes: 5 };

describe('IndexedDbStorageAdapter', () => {
  it('stores a file in chunks and marks completion only after close', async () => {
    const adapter = createAdapter(2);
    expect(await adapter.isAvailable()).toBe(true);

    const session = await adapter.begin(SOURCE);
    await session.write(new Uint8Array([1, 2, 3, 4, 5]));
    expect(session.bytesWritten).toBe(5);
    expect(await adapter.list()).toHaveLength(0);
    expect(await adapter.get(session.id)).toBeNull();

    const asset = await session.close();
    expect(asset.size).toBe(5);
    expect(asset.storageKind).toBe('indexeddb');

    const file = await asset.getFile();
    expect(file.name).toBe('voice.mp3');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3, 4, 5]),
    );
    expect(new Uint8Array(await readAll(await asset.createReadStream()))).toEqual(
      new Uint8Array([1, 2, 3, 4, 5]),
    );

    const list = await adapter.list();
    expect(list).toHaveLength(1);
    expect(list[0]?.name).toBe('voice.mp3');

    const usage = await adapter.usage();
    expect(usage.temporaryBytes).toBe(5);
    expect(usage.quotaBytes).toBe(300);
  });

  it('aborts a session and removes metadata plus chunks', async () => {
    const adapter = createAdapter(2);
    const session = await adapter.begin(SOURCE);
    await session.write(new Uint8Array([1, 2, 3]));
    await session.abort();
    expect(await adapter.list()).toHaveLength(0);
    expect(await adapter.get(session.id)).toBeNull();
    const usage = await adapter.usage();
    expect(usage.temporaryBytes).toBe(0);
  });

  it('deletes completed assets and their chunks', async () => {
    const adapter = createAdapter(2);
    const session = await adapter.begin(SOURCE);
    await session.write(new Uint8Array([1, 2, 3]));
    const asset = await session.close();
    await adapter.delete(asset.id);
    expect(await adapter.list()).toHaveLength(0);
    expect(await adapter.get(asset.id)).toBeNull();
  });

  it('clears all records', async () => {
    const adapter = createAdapter(2);
    const first = await adapter.begin(SOURCE);
    await first.write(new Uint8Array([1, 2]));
    await first.close();
    const second = await adapter.begin(SOURCE);
    await second.write(new Uint8Array([3, 4]));
    await second.close();
    await adapter.clear();
    expect(await adapter.list()).toHaveLength(0);
  });

  it('refuses writes after close and supports empty chunks', async () => {
    const adapter = createAdapter(2);
    const session = await adapter.begin(SOURCE);
    await session.write(new Uint8Array(0));
    await session.close();
    await expect(session.write(new Uint8Array([1]))).rejects.toMatchObject({
      code: 'storage-write',
    });
  });

  it('opens separate databases without sharing state', async () => {
    const first = createAdapter(2);
    const second = createAdapter(2);
    const session = await first.begin(SOURCE);
    await session.write(new Uint8Array([1]));
    await session.close();
    expect(await first.list()).toHaveLength(1);
    expect(await second.list()).toHaveLength(0);
  });
});
