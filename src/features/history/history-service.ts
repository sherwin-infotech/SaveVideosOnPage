import { systemClock, type Clock } from '@/shared/lib/async';
import { createId } from '@/shared/lib/id';

export interface HistoryEntry {
  readonly id: string;
  /** Hostname only. Full URLs are intentionally not persisted. */
  readonly host: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly method: 'browser-download' | 'file-system-access';
  readonly completedAt: number;
}

export interface HistoryRepository {
  list(): Promise<readonly HistoryEntry[]>;
  add(entry: HistoryEntry): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

export interface HistoricalDownload {
  readonly host: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly method: 'browser-download' | 'file-system-access';
}

export interface HistoryServiceOptions {
  readonly factory?: IDBFactory;
  readonly limit: number;
  readonly clock?: Clock;
  readonly dbName?: string;
}

type HistoryRecord = HistoryEntry;

const STORE = 'history';
const DB_VERSION = 1;

/** Small in-memory history used when IndexedDB is unavailable. */
export class MemoryHistoryRepository implements HistoryRepository {
  private entries: HistoryEntry[] = [];

  async list(): Promise<readonly HistoryEntry[]> {
    return [...this.entries].sort((a, b) => b.completedAt - a.completedAt);
  }

  async add(entry: HistoryEntry): Promise<void> {
    this.entries.push(entry);
  }

  async remove(id: string): Promise<void> {
    this.entries = this.entries.filter((entry) => entry.id !== id);
  }

  async clear(): Promise<void> {
    this.entries = [];
  }
}

export class IndexedDbHistoryRepository implements HistoryRepository {
  private readonly factory: IDBFactory;
  private readonly dbName: string;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(factory: IDBFactory, dbName = 'savevideos-metadata') {
    this.factory = factory;
    this.dbName = dbName;
  }

  async isAvailable(): Promise<boolean> {
    try {
      await this.ensureDb();
      return true;
    } catch {
      return false;
    }
  }

  async list(): Promise<readonly HistoryEntry[]> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE, 'readonly');
    const records = await requestResult<HistoryRecord[]>(
      tx.objectStore(STORE).getAll(),
    );
    return records
      .filter(isHistoryEntry)
      .sort((a, b) => b.completedAt - a.completedAt);
  }

  async add(entry: HistoryEntry): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(entry);
    await transactionDone(tx);
  }

  async remove(id: string): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    await transactionDone(tx);
  }

  async clear(): Promise<void> {
    const db = await this.ensureDb();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    await transactionDone(tx);
  }

  private ensureDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.factory.open(this.dbName, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () =>
        reject(new Error('Another tab is holding the history database open.'));
    });
    this.dbPromise = promise;
    promise.catch(() => {
      if (this.dbPromise === promise) this.dbPromise = null;
    });
    return promise;
  }
}

/**
 * Coordinates persistence and fallback. History never stores URLs, query
 * strings or tokens â€” only the host, file name, size and completion time.
 */
export class HistoryService {
  private readonly factory: IDBFactory | null;
  private readonly limit: number;
  private readonly clock: Clock;
  private readonly dbName: string;
  private readonly memory = new MemoryHistoryRepository();
  private repository: HistoryRepository | null = null;
  private initialization: Promise<HistoryRepository> | null = null;
  private usingFallback = false;

  constructor(options: HistoryServiceOptions) {
    this.factory =
      options.factory ??
      (typeof indexedDB === 'undefined' ? null : indexedDB);
    this.limit = Math.max(1, Math.floor(options.limit));
    this.clock = options.clock ?? systemClock;
    this.dbName = options.dbName ?? 'savevideos-metadata';
  }

  get isPersistent(): boolean {
    return !this.usingFallback;
  }

  async recordCompleted(download: HistoricalDownload): Promise<HistoryEntry> {
    const entry: HistoryEntry = {
      id: createId('hist'),
      host: download.host,
      fileName: download.fileName,
      mimeType: download.mimeType,
      sizeBytes: download.sizeBytes,
      method: download.method,
      completedAt: this.clock.now(),
    };

    try {
      const repository = await this.getRepository();
      await repository.add(entry);
      await this.prune(repository);
      return entry;
    } catch {
      this.usingFallback = true;
      this.repository = this.memory;
      await this.memory.add(entry);
      return entry;
    }
  }

  async list(): Promise<readonly HistoryEntry[]> {
    try {
      const repository = await this.getRepository();
      return await repository.list();
    } catch {
      this.usingFallback = true;
      this.repository = this.memory;
      return this.memory.list();
    }
  }

  async remove(id: string): Promise<void> {
    const repository = await this.getRepository();
    await repository.remove(id);
  }

  async clear(): Promise<void> {
    const repository = await this.getRepository();
    await repository.clear();
  }

  private getRepository(): Promise<HistoryRepository> {
    if (this.repository) return Promise.resolve(this.repository);
    if (!this.initialization) {
      this.initialization = this.initialize();
    }
    return this.initialization;
  }

  private async initialize(): Promise<HistoryRepository> {
    if (this.factory) {
      try {
        const idb = new IndexedDbHistoryRepository(this.factory, this.dbName);
        if (await idb.isAvailable()) {
          this.repository = idb;
          return idb;
        }
      } catch {
        // Fall through to memory.
      }
    }
    this.usingFallback = true;
    this.repository = this.memory;
    return this.memory;
  }

  private async prune(repository: HistoryRepository): Promise<void> {
    const entries = await repository.list();
    if (entries.length <= this.limit) return;
    const excess = entries.slice(this.limit);
    for (const entry of excess) {
      await repository.remove(entry.id);
    }
  }
}

function isHistoryEntry(value: unknown): value is HistoryEntry {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<HistoryEntry>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.host === 'string' &&
    typeof candidate.fileName === 'string' &&
    typeof candidate.mimeType === 'string' &&
    typeof candidate.sizeBytes === 'number' &&
    Number.isFinite(candidate.sizeBytes) &&
    (candidate.method === 'browser-download' ||
      candidate.method === 'file-system-access') &&
    typeof candidate.completedAt === 'number' &&
    Number.isFinite(candidate.completedAt)
  );
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
