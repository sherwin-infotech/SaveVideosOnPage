import { describe, expect, it } from 'vitest';
import { MemoryStorageAdapter } from '@/engines/storage/memory-storage';
import { OpfsStorageAdapter } from '@/engines/storage/opfs-storage';
import { createFakeOpfsRoot } from './helpers/fake-opfs';

const SOURCE = {
  name: 'clip.mp4',
  mimeType: 'video/mp4',
  expectedBytes: 4,
};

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

describe('MemoryStorageAdapter', () => {
  it('writes, reads back, lists and deletes a completed asset', async () => {
    const adapter = new MemoryStorageAdapter({ limitBytes: 1024 });
    const session = await adapter.begin(SOURCE);
    await session.write(new Uint8Array([1, 2]));
    await session.write(new Uint8Array([3, 4]));
    expect(session.bytesWritten).toBe(4);

    const asset = await session.close();
    expect(asset.size).toBe(4);
    expect(asset.name).toBe('clip.mp4');

    const file = await asset.getFile();
    expect(file.size).toBe(4);
    expect(new Uint8Array(await readAll(await asset.createReadStream()))).toEqual(
      new Uint8Array([1, 2, 3, 4]),
    );

    expect(await adapter.list()).toHaveLength(1);
    expect(await adapter.get(asset.id)).not.toBeNull();
    await adapter.delete(asset.id);
    expect(await adapter.get(asset.id)).toBeNull();
  });

  it('does not expose an unclosed session as a stored asset', async () => {
    const adapter = new MemoryStorageAdapter({ limitBytes: 1024 });
    const session = await adapter.begin(SOURCE);
    await session.write(new Uint8Array([1]));
    expect(await adapter.get(session.id)).toBeNull();
    expect(await adapter.list()).toHaveLength(0);
  });

  it('aborts and removes partial data', async () => {
    const adapter = new MemoryStorageAdapter({ limitBytes: 1024 });
    const session = await adapter.begin(SOURCE);
    await session.write(new Uint8Array([1, 2]));
    await session.abort();
    expect(await adapter.list()).toHaveLength(0);
    expect(await adapter.get(session.id)).toBeNull();
  });

  it('enforces the explicit memory limit', async () => {
    const adapter = new MemoryStorageAdapter({ limitBytes: 2 });
    const session = await adapter.begin(SOURCE);
    await expect(session.write(new Uint8Array([1, 2, 3]))).rejects.toMatchObject({
      code: 'storage-quota',
    });
  });

  it('refuses to write after close', async () => {
    const adapter = new MemoryStorageAdapter({ limitBytes: 1024 });
    const session = await adapter.begin(SOURCE);
    await session.close();
    await expect(session.write(new Uint8Array([1]))).rejects.toMatchObject({
      code: 'storage-write',
    });
  });

  it('reports usage and clears everything', async () => {
    const adapter = new MemoryStorageAdapter({ limitBytes: 1024 });
    const session = await adapter.begin(SOURCE);
    await session.write(new Uint8Array([1, 2, 3]));
    await session.close();
    const usage = await adapter.usage();
    expect(usage.temporaryBytes).toBe(3);
    await adapter.clear();
    expect(await adapter.list()).toHaveLength(0);
  });
});

describe('OpfsStorageAdapter', () => {
  function createAdapter() {
    const root = createFakeOpfsRoot();
    const adapter = new OpfsStorageAdapter({
      getRoot: async () => root,
      estimate: async () => ({ usage: 100, quota: 1000 }),
    });
    return { root, adapter };
  }

  it('reports availability', async () => {
    const { adapter } = createAdapter();
    expect(await adapter.isAvailable()).toBe(true);
  });

  it('uses a metadata sidecar to mark completion', async () => {
    const { adapter, root } = createAdapter();
    const appDir = await root.getDirectoryHandle('savevideos-assets', { create: true });
    void appDir;

    const session = await adapter.begin(SOURCE);
    await session.write(new Uint8Array([1, 2]));
    expect(await adapter.list()).toHaveLength(0);
    expect(await adapter.get(session.id)).toBeNull();

    await session.write(new Uint8Array([3, 4]));
    const asset = await session.close();
    expect(asset.size).toBe(4);
    expect(asset.storageKind).toBe('opfs');

    expect(await adapter.list()).toHaveLength(1);
    const stored = await adapter.get(asset.id);
    expect(stored).not.toBeNull();
    if (!stored) return;
    const file = await stored.getFile();
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(new Uint8Array(await readAll(await stored.createReadStream()))).toEqual(
      new Uint8Array([1, 2, 3, 4]),
    );

    const usage = await adapter.usage();
    expect(usage.temporaryBytes).toBe(4);
    expect(usage.quotaBytes).toBe(1000);

    await adapter.delete(asset.id);
    expect(await adapter.get(asset.id)).toBeNull();
    expect(await adapter.list()).toHaveLength(0);
  });

  it('aborts a partial write and removes both files', async () => {
    const { adapter } = createAdapter();
    const session = await adapter.begin(SOURCE);
    await session.write(new Uint8Array([1, 2]));
    await session.abort();
    expect(await adapter.get(session.id)).toBeNull();
    expect(await adapter.list()).toHaveLength(0);
  });

  it('ignores invalid asset identifiers', async () => {
    const { adapter } = createAdapter();
    expect(await adapter.get('../../escape')).toBeNull();
    await expect(adapter.delete('../../escape')).resolves.toBeUndefined();
  });

  it('clears all managed files', async () => {
    const { adapter } = createAdapter();
    const session = await adapter.begin(SOURCE);
    await session.write(new Uint8Array([1]));
    await session.close();
    await adapter.clear();
    expect(await adapter.list()).toHaveLength(0);
  });

  it('handles directory enumeration through values()', async () => {
    const { adapter } = createAdapter();
    const session = await adapter.begin(SOURCE);
    await session.write(new Uint8Array([7, 8]));
    await session.close();
    expect(await adapter.list()).toHaveLength(1);
  });
});
