/**
 * Storage contracts.
 *
 * The download engine writes through `StorageWriteSession` and never assumes a
 * particular backend. OPFS streams to disk-backed storage, IndexedDB writes
 * chunks, and the memory adapter exists for tests and as an explicitly limited
 * last resort.
 */

export type StorageKind = 'opfs' | 'indexeddb' | 'memory';

export type StoragePreference = 'auto' | StorageKind;

export interface AssetSource {
  readonly name: string;
  readonly mimeType: string;
  readonly expectedBytes: number | null;
}

export interface StoredAssetDescriptor {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly createdAt: number;
  readonly storageKind: StorageKind;
}

export interface StoredAsset extends StoredAssetDescriptor {
  getFile(): Promise<File>;
  createReadStream(): Promise<ReadableStream<Uint8Array>>;
}

export interface StorageWriteSession {
  readonly id: string;
  readonly bytesWritten: number;
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<StoredAsset>;
  abort(): Promise<void>;
}

export interface StorageUsage {
  /** Bytes held by SaveVideos temporary assets in this backend. */
  readonly temporaryBytes: number | null;
  /** Origin-wide usage reported by the browser, when available. */
  readonly originUsedBytes: number | null;
  /** Origin quota reported by the browser, when available. */
  readonly quotaBytes: number | null;
}

export interface StorageAdapter {
  readonly kind: StorageKind;
  isAvailable(): Promise<boolean>;
  begin(source: AssetSource): Promise<StorageWriteSession>;
  get(assetId: string): Promise<StoredAsset | null>;
  delete(assetId: string): Promise<void>;
  list(): Promise<readonly StoredAssetDescriptor[]>;
  usage(): Promise<StorageUsage>;
  clear(): Promise<void>;
}

export interface StorageEstimateResult {
  readonly usage?: number;
  readonly quota?: number;
}

export type EstimateStorage = () => Promise<StorageEstimateResult | null>;
