import { AppError } from '@/shared/lib/errors';
import { createId } from '@/shared/lib/id';
import { systemClock, type Clock } from '@/shared/lib/async';
import type {
  AssetSource,
  StorageAdapter,
  StorageKind,
  StorageUsage,
  StorageWriteSession,
  StoredAsset,
  StoredAssetDescriptor,
} from './types';

interface MemoryRecord {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly createdAt: number;
  readonly chunks: Uint8Array[];
  size: number;
  complete: boolean;
}

/**
 * Explicitly limited fallback. Never used silently for large files: the write
 * session refuses to cross `limitBytes` and the UI explains why.
 */
export class MemoryStorageAdapter implements StorageAdapter {
  readonly kind: StorageKind = 'memory';
  private readonly records = new Map<string, MemoryRecord>();
  private readonly limitBytes: number;
  private readonly clock: Clock;

  constructor(options: { readonly limitBytes: number; readonly clock?: Clock }) {
    this.limitBytes = options.limitBytes;
    this.clock = options.clock ?? systemClock;
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async begin(source: AssetSource): Promise<StorageWriteSession> {
    const record: MemoryRecord = {
      id: createId('mem'),
      name: source.name,
      mimeType: source.mimeType,
      createdAt: this.clock.now(),
      chunks: [],
      size: 0,
      complete: false,
    };
    this.records.set(record.id, record);
    return new MemoryWriteSession(this, record);
  }

  async get(assetId: string): Promise<StoredAsset | null> {
    const record = this.records.get(assetId);
    if (!record || !record.complete) return null;
    return toStoredAsset(record);
  }

  async delete(assetId: string): Promise<void> {
    this.records.delete(assetId);
  }

  async list(): Promise<readonly StoredAssetDescriptor[]> {
    return [...this.records.values()]
      .filter((record) => record.complete)
      .map(toDescriptor)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async usage(): Promise<StorageUsage> {
    let temporaryBytes = 0;
    for (const record of this.records.values()) temporaryBytes += record.size;
    return {
      temporaryBytes,
      originUsedBytes: temporaryBytes,
      quotaBytes: null,
    };
  }

  async clear(): Promise<void> {
    this.records.clear();
  }

  /** @internal */
  append(record: MemoryRecord, chunk: Uint8Array): void {
    if (!chunk.byteLength) return;
    if (record.size + chunk.byteLength > this.limitBytes) {
      throw new AppError(
        'storage-quota',
        `The in-memory fallback is limited to ${Math.round(
          this.limitBytes / (1024 * 1024),
        )} MB. This file is larger.`,
        {
          hint: 'Use a browser with OPFS or IndexedDB enabled, or download a smaller file. Nothing was kept.',
          retryable: false,
        },
      );
    }
    // Copy so the caller may reuse its buffer.
    record.chunks.push(chunk.slice());
    record.size += chunk.byteLength;
  }

  /** @internal */
  complete(record: MemoryRecord): StoredAsset {
    record.complete = true;
    return toStoredAsset(record);
  }

  /** @internal */
  removeRecord(record: MemoryRecord): void {
    this.records.delete(record.id);
  }
}

class MemoryWriteSession implements StorageWriteSession {
  readonly id: string;
  private readonly adapter: MemoryStorageAdapter;
  private readonly record: MemoryRecord;
  private closed = false;

  constructor(adapter: MemoryStorageAdapter, record: MemoryRecord) {
    this.adapter = adapter;
    this.record = record;
    this.id = record.id;
  }

  get bytesWritten(): number {
    return this.record.size;
  }

  async write(chunk: Uint8Array): Promise<void> {
    this.assertOpen();
    this.adapter.append(this.record, chunk);
  }

  async close(): Promise<StoredAsset> {
    this.assertOpen();
    this.closed = true;
    return this.adapter.complete(this.record);
  }

  async abort(): Promise<void> {
    this.closed = true;
    this.adapter.removeRecord(this.record);
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new AppError('storage-write', 'This memory storage session is already closed.');
    }
  }
}

function toDescriptor(record: MemoryRecord): StoredAssetDescriptor {
  return {
    id: record.id,
    name: record.name,
    mimeType: record.mimeType,
    size: record.size,
    createdAt: record.createdAt,
    storageKind: 'memory',
  };
}

function toStoredAsset(record: MemoryRecord): StoredAsset {
  return {
    ...toDescriptor(record),
    async getFile() {
      const blob = new Blob(record.chunks as BlobPart[], {
        type: record.mimeType || 'application/octet-stream',
      });
      return new File([blob], record.name, {
        type: record.mimeType || 'application/octet-stream',
        lastModified: record.createdAt,
      });
    },
    async createReadStream() {
      const blob = new Blob(record.chunks as BlobPart[]);
      if (typeof blob.stream === 'function') return blob.stream();
      // Older environments: yield a single buffer.
      const buffer = await blob.arrayBuffer();
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(buffer));
          controller.close();
        },
      });
    },
  };
}
