import { AppError } from '@/shared/lib/errors';
import { createId } from '@/shared/lib/id';
import { systemClock, type Clock } from '@/shared/lib/async';
import type {
  AssetSource,
  EstimateStorage,
  StorageAdapter,
  StorageKind,
  StorageUsage,
  StorageWriteSession,
  StoredAsset,
  StoredAssetDescriptor,
} from './types';

const ASSETS_STORE = 'assets';
const CHUNKS_STORE = 'chunks';
const DB_VERSION = 1;

interface IdbAssetRecord {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly chunkCount: number;
  readonly createdAt: number;
  readonly completed: boolean;
}

interface IdbChunkRecord {
  readonly assetId: string;
  readonly index: number;
  readonly data: ArrayBuffer;
}

interface IndexedDbOptions {
  readonly factory: IDBFactory;
  readonly dbName?: string;
  readonly chunkSizeBytes?: number;
  readonly clock?: Clock;
  readonly estimate?: EstimateStorage;
}

/**
 * Chunked IndexedDB fallback.
 *
 * Chunks are written in append-only order; metadata is marked complete only
 * after the final byte is stored, so an interrupted session is never offered
 * as a downloadable file.
 */
export class IndexedDbStorageAdapter implements StorageAdapter {
  readonly kind: StorageKind = 'indexeddb';
  private readonly factory: IDBFactory;
  private readonly dbName: string;
  private readonly chunkSizeBytes: number;
  private readonly clock: Clock;
  private readonly estimate: EstimateStorage | undefined;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(options: IndexedDbOptions) {
    this.factory = options.factory;
    this.dbName = options.dbName ?? 'savevideos-storage';
    this.chunkSizeBytes = options.chunkSizeBytes ?? 4 * 1024 * 1024;
    this.clock = options.clock ?? systemClock;
    this.estimate = options.estimate;
  }

  async isAvailable(): Promise<boolean> {
    try {
      await this.ensureDb();
      return true;
    } catch {
      return false;
    }
  }

  async begin(source: AssetSource): Promise<StorageWriteSession> {
    const db = await this.ensureDb();
    const record: IdbAssetRecord = {
      id: createId('idb'),
      name: source.name,
      mimeType: source.mimeType,
      size: 0,
      chunkCount: 0,
      createdAt: this.clock.now(),
      completed: false,
    };
    const tx = db.transaction(ASSETS_STORE, 'readwrite');
    tx.objectStore(ASSETS_STORE).put(record);
    await transactionDone(tx);
    return new IndexedDbWriteSession(this, record, this.chunkSizeBytes);
  }

  async get(assetId: string): Promise<StoredAsset | null> {
    const db = await this.ensureDb();
    const tx = db.transaction(ASSETS_STORE, 'readonly');
    const record = await requestResult<IdbAssetRecord | undefined>(
      tx.objectStore(ASSETS_STORE).get(assetId),
    );
    if (!record || !record.completed) return null;
    return this.makeAsset(record, db);
  }

  async delete(assetId: string): Promise<void> {
    const db = await this.ensureDb();
    await this.deleteChunks(db, assetId);
    const tx = db.transaction(ASSETS_STORE, 'readwrite');
    tx.objectStore(ASSETS_STORE).delete(assetId);
    await transactionDone(tx);
  }

  async list(): Promise<readonly StoredAssetDescriptor[]> {
    const db = await this.ensureDb();
    const tx = db.transaction(ASSETS_STORE, 'readonly');
    const records = await requestResult<IdbAssetRecord[]>(
      tx.objectStore(ASSETS_STORE).getAll(),
    );
    return records
      .filter((record) => record.completed)
      .map(toDescriptor)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async usage(): Promise<StorageUsage> {
    const db = await this.ensureDb();
    const tx = db.transaction(ASSETS_STORE, 'readonly');
    const records = await requestResult<IdbAssetRecord[]>(
      tx.objectStore(ASSETS_STORE).getAll(),
    );
    const temporaryBytes = records.reduce((sum, record) => sum + record.size, 0);
    const estimate = this.estimate ? await safeEstimate(this.estimate) : null;
    return {
      temporaryBytes,
      originUsedBytes: estimate?.usage ?? null,
      quotaBytes: estimate?.quota ?? null,
    };
  }

  async clear(): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction([ASSETS_STORE, CHUNKS_STORE], 'readwrite');
    tx.objectStore(ASSETS_STORE).clear();
    tx.objectStore(CHUNKS_STORE).clear();
    await transactionDone(tx);
  }

  /** @internal */
  async writeChunks(recordId: string, startIndex: number, parts: readonly Uint8Array[]): Promise<number> {
    const db = await this.ensureDb();
    const tx = db.transaction(CHUNKS_STORE, 'readwrite');
    const store = tx.objectStore(CHUNKS_STORE);
    let index = startIndex;
    for (const part of parts) {
      const data = part.buffer.slice(
        part.byteOffset,
        part.byteOffset + part.byteLength,
      ) as ArrayBuffer;
      const chunk: IdbChunkRecord = { assetId: recordId, index, data };
      store.put(chunk);
      index += 1;
    }
    await transactionDone(tx);
    return index;
  }

  /** @internal */
  async finalize(record: IdbAssetRecord, size: number, chunkCount: number): Promise<StoredAsset> {
    const db = await this.ensureDb();
    const completed: IdbAssetRecord = {
      ...record,
      size,
      chunkCount,
      completed: true,
    };
    const tx = db.transaction(ASSETS_STORE, 'readwrite');
    tx.objectStore(ASSETS_STORE).put(completed);
    await transactionDone(tx);
    return this.makeAsset(completed, db);
  }

  /** @internal */
  async abortRecord(recordId: string): Promise<void> {
    await this.delete(recordId);
  }

  private ensureDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = this.factory.open(this.dbName, DB_VERSION);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(ASSETS_STORE)) {
          db.createObjectStore(ASSETS_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(CHUNKS_STORE)) {
          const chunks = db.createObjectStore(CHUNKS_STORE, {
            keyPath: ['assetId', 'index'],
          });
          chunks.createIndex('assetId', 'assetId', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(wrapStorageError(request.error));
      request.onblocked = () =>
        reject(
          new AppError(
            'storage-unavailable',
            'Another tab is holding an older SaveVideos database open.',
            { hint: 'Close other SaveVideos tabs and try again.' },
          ),
        );
    });
    this.dbPromise = promise;
    promise.catch(() => {
      if (this.dbPromise === promise) this.dbPromise = null;
    });
    return promise;
  }

  private makeAsset(record: IdbAssetRecord, db: IDBDatabase): StoredAsset {
    const descriptor = toDescriptor(record);
    return {
      ...descriptor,
      async getFile() {
        const parts: BlobPart[] = [];
        for (let index = 0; index < record.chunkCount; index += 1) {
          const chunk = await readChunk(db, record.id, index);
          parts.push(chunk);
        }
        const blob = new Blob(parts, {
          type: record.mimeType || 'application/octet-stream',
        });
        return new File([blob], record.name, {
          type: record.mimeType || 'application/octet-stream',
          lastModified: record.createdAt,
        });
      },
      async createReadStream() {
        let index = 0;
        return new ReadableStream<Uint8Array>({
          async pull(controller) {
            if (index >= record.chunkCount) {
              controller.close();
              return;
            }
            try {
              const chunk = await readChunk(db, record.id, index);
              index += 1;
              controller.enqueue(new Uint8Array(chunk));
            } catch (error) {
              controller.error(error);
            }
          },
        });
      },
    };
  }

  private async deleteChunks(db: IDBDatabase, assetId: string): Promise<void> {
    const tx = db.transaction(CHUNKS_STORE, 'readwrite');
    const store = tx.objectStore(CHUNKS_STORE);
    const range = IDBKeyRange.bound([assetId, 0], [assetId, Number.MAX_SAFE_INTEGER]);
    const cursorRequest = store.openCursor(range);
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
    await transactionDone(tx);
  }
}

class IndexedDbWriteSession implements StorageWriteSession {
  readonly id: string;
  private readonly adapter: IndexedDbStorageAdapter;
  private readonly record: IdbAssetRecord;
  private readonly chunkSizeBytes: number;
  private bytes = 0;
  private chunkCount = 0;
  private closed = false;

  constructor(
    adapter: IndexedDbStorageAdapter,
    record: IdbAssetRecord,
    chunkSizeBytes: number,
  ) {
    this.adapter = adapter;
    this.record = record;
    this.chunkSizeBytes = chunkSizeBytes;
    this.id = record.id;
  }

  get bytesWritten(): number {
    return this.bytes;
  }

  async write(chunk: Uint8Array): Promise<void> {
    this.assertOpen();
    if (chunk.byteLength === 0) return;

    const parts: Uint8Array[] = [];
    for (let offset = 0; offset < chunk.byteLength; offset += this.chunkSizeBytes) {
      parts.push(chunk.subarray(offset, offset + this.chunkSizeBytes));
    }
    try {
      this.chunkCount = await this.adapter.writeChunks(
        this.record.id,
        this.chunkCount,
        parts,
      );
      this.bytes += chunk.byteLength;
    } catch (error) {
      throw wrapStorageError(error);
    }
  }

  async close(): Promise<StoredAsset> {
    this.assertOpen();
    this.closed = true;
    return this.adapter.finalize(this.record, this.bytes, this.chunkCount);
  }

  async abort(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.adapter.abortRecord(this.record.id);
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new AppError('storage-write', 'This IndexedDB storage session is already closed.');
    }
  }
}

function toDescriptor(record: IdbAssetRecord): StoredAssetDescriptor {
  return {
    id: record.id,
    name: record.name,
    mimeType: record.mimeType,
    size: record.size,
    createdAt: record.createdAt,
    storageKind: 'indexeddb',
  };
}

async function readChunk(db: IDBDatabase, assetId: string, index: number): Promise<ArrayBuffer> {
  const tx = db.transaction(CHUNKS_STORE, 'readonly');
  const chunk = await requestResult<IdbChunkRecord | undefined>(
    tx.objectStore(CHUNKS_STORE).get([assetId, index]),
  );
  if (!chunk) {
    throw new AppError(
      'storage-write',
      'A stored chunk is missing; the temporary file is incomplete.',
    );
  }
  return chunk.data;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(wrapStorageError(request.error));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(wrapStorageError(tx.error));
    tx.onabort = () => reject(wrapStorageError(tx.error));
  });
}

function wrapStorageError(error: unknown): unknown {
  if (!error) return new AppError('storage-write', 'Browser storage rejected the write.');
  if (error instanceof Error) return error;
  return new AppError('storage-write', String(error));
}

async function safeEstimate(
  estimate: EstimateStorage,
): Promise<{ usage?: number; quota?: number } | null> {
  try {
    return await estimate();
  } catch {
    return null;
  }
}
