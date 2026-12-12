import { systemClock, type Clock } from '@/shared/lib/async';
import { MemoryStorageAdapter } from './memory-storage';
import { IndexedDbStorageAdapter } from './indexeddb-storage';
import { OpfsStorageAdapter } from './opfs-storage';
import type { FileSystemDirectoryHandleLike, StorageManagerLike } from './file-system-types';
import type {
  EstimateStorage,
  StorageAdapter,
  StorageKind,
  StoragePreference,
} from './types';

interface BrowserStorageScope {
  readonly navigator?: {
    readonly storage?: StorageManagerLike;
  };
  readonly indexedDB?: IDBFactory;
}

export interface StorageBackendFactoryOptions {
  readonly capabilities: {
    readonly opfs: boolean;
    readonly indexedDb: boolean;
  };
  readonly memoryLimitBytes: number;
  readonly idbChunkSizeBytes: number;
  readonly clock?: Clock;
  readonly estimate?: EstimateStorage;
  readonly getOpfsRoot?: () => Promise<FileSystemDirectoryHandleLike>;
  readonly idbFactory?: IDBFactory | null;
  readonly scope?: BrowserStorageScope;
}

export interface StorageSelection {
  readonly adapter: StorageAdapter;
  readonly requested: StoragePreference;
  readonly fellBack: boolean;
  readonly notices: readonly string[];
}

const BACKEND_ORDER: readonly Exclude<StorageKind, 'memory'>[] = ['opfs', 'indexeddb'];

/**
 * Builds and selects storage backends. Selection is driven by real probes, not
 * just feature flags: a browser may advertise OPFS yet fail to create handles
 * in private mode.
 */
export class StorageBackendFactory {
  private readonly options: StorageBackendFactoryOptions;
  private readonly adapters = new Map<StorageKind, StorageAdapter>();

  constructor(options: StorageBackendFactoryOptions) {
    this.options = options;
  }

  create(kind: StorageKind): StorageAdapter {
    const cached = this.adapters.get(kind);
    if (cached) return cached;

    let adapter: StorageAdapter;
    switch (kind) {
      case 'opfs': {
        const getRoot = this.options.getOpfsRoot ?? this.defaultOpfsRoot();
        if (!getRoot || !this.options.capabilities.opfs) {
          throw new Error('OPFS is not available in this browser.');
        }
        adapter = new OpfsStorageAdapter({
          getRoot,
          clock: this.options.clock ?? systemClock,
          estimate: this.options.estimate,
        });
        break;
      }
      case 'indexeddb': {
        const factory =
          this.options.idbFactory ??
          this.options.scope?.indexedDB ??
          (typeof indexedDB !== 'undefined' ? indexedDB : null);
        if (!factory || !this.options.capabilities.indexedDb) {
          throw new Error('IndexedDB is not available in this browser.');
        }
        adapter = new IndexedDbStorageAdapter({
          factory,
          chunkSizeBytes: this.options.idbChunkSizeBytes,
          clock: this.options.clock ?? systemClock,
          estimate: this.options.estimate,
        });
        break;
      }
      case 'memory': {
        adapter = new MemoryStorageAdapter({
          limitBytes: this.options.memoryLimitBytes,
          clock: this.options.clock ?? systemClock,
        });
        break;
      }
    }

    this.adapters.set(kind, adapter);
    return adapter;
  }

  async select(preference: StoragePreference): Promise<StorageSelection> {
    const notices: string[] = [];
    const order: StorageKind[] =
      preference === 'auto'
        ? ['opfs', 'indexeddb', 'memory']
        : [preference, ...BACKEND_ORDER.filter((kind) => kind !== preference), 'memory'];

    const uniqueOrder = [...new Set(order)];

    for (const kind of uniqueOrder) {
      if (kind === 'memory') {
        const adapter = this.create('memory');
        return {
          adapter,
          requested: preference,
          fellBack: preference !== 'auto' && preference !== 'memory',
          notices: [
            ...notices,
            'Using the in-memory fallback. Files are capped and disappear when this tab reloads.',
          ],
        };
      }

      try {
        const adapter = this.create(kind);
        const available = await adapter.isAvailable();
        if (!available) {
          notices.push(describeUnavailable(kind));
          continue;
        }
        return {
          adapter,
          requested: preference,
          fellBack: preference !== 'auto' && preference !== kind,
          notices,
        };
      } catch {
        notices.push(describeUnavailable(kind));
      }
    }

    // Memory is always constructible; this is unreachable unless its
    // constructor is broken.
    throw new Error('No storage backend could be created.');
  }

  /** Returns every backend that can be instantiated, for startup cleanup. */
  async createAllAvailable(): Promise<readonly StorageAdapter[]> {
    const adapters: StorageAdapter[] = [];
    for (const kind of BACKEND_ORDER) {
      try {
        const adapter = this.create(kind);
        if (await adapter.isAvailable()) adapters.push(adapter);
      } catch {
        // Skip unavailable backends.
      }
    }
    return adapters;
  }

  private defaultOpfsRoot(): (() => Promise<FileSystemDirectoryHandleLike>) | null {
    const storage = this.options.scope?.navigator?.storage;
    if (!storage || typeof storage.getDirectory !== 'function') return null;
    return () => {
      const getDirectory = storage.getDirectory;
      if (!getDirectory) throw new Error('OPFS is unavailable.');
      return getDirectory.call(storage);
    };
  }
}

function describeUnavailable(kind: StorageKind): string {
  if (kind === 'opfs') {
    return 'OPFS could not be opened; trying the next storage backend.';
  }
  if (kind === 'indexeddb') {
    return 'IndexedDB could not be opened; falling back to limited memory storage.';
  }
  return 'Only limited memory storage is available.';
}
