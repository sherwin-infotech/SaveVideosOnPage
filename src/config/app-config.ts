/**
 * Build-time configuration. Every `VITE_*` value is public and embedded in the
 * client bundle — see docs/CONFIGURATION.md. There are no secrets because there
 * is no backend and no third-party API.
 */

export interface AppConfig {
  /** Hard ceiling for one prepared asset. */
  readonly maxBufferBytes: number;
  /** Exact hostnames allowed over HTTP and exempt from the private-network guard. */
  readonly allowHttpHosts: readonly string[];
  /** Age after which abandoned temporary assets are deleted on startup. */
  readonly tempAssetTtlMs: number;
  /** Memory fallback cap when neither OPFS nor IndexedDB can be used. */
  readonly memoryFallbackLimitBytes: number;
  /** Chunk size for the IndexedDB adapter. */
  readonly idbChunkSizeBytes: number;
  /** Timeout for metadata probes. */
  readonly inspectionTimeoutMs: number;
  /** Delay before a prepared Blob URL is revoked (lets the browser start the download). */
  readonly blobUrlRevokeDelayMs: number;
  /** Maximum history entries kept on the device. */
  readonly historyLimit: number;
  /** Default retry policy for interrupted streams. */
  readonly retry: {
    readonly maxAttempts: number;
    readonly baseDelayMs: number;
    readonly maxDelayMs: number;
    readonly jitterRatio: number;
  };
}

export const DEFAULT_CONFIG: AppConfig = {
  maxBufferBytes: 2 * 1024 * 1024 * 1024,
  allowHttpHosts: [],
  tempAssetTtlMs: 24 * 60 * 60 * 1000,
  memoryFallbackLimitBytes: 96 * 1024 * 1024,
  idbChunkSizeBytes: 4 * 1024 * 1024,
  inspectionTimeoutMs: 15_000,
  blobUrlRevokeDelayMs: 1_500,
  historyLimit: 100,
  retry: {
    maxAttempts: 3,
    baseDelayMs: 500,
    maxDelayMs: 8_000,
    jitterRatio: 0.2,
  },
};

type RawEnv = Record<string, unknown>;

export function loadConfig(env: RawEnv = import.meta.env as RawEnv): AppConfig {
  return {
    ...DEFAULT_CONFIG,
    maxBufferBytes: readPositiveInteger(
      env['VITE_MAX_BUFFER_BYTES'],
      DEFAULT_CONFIG.maxBufferBytes,
    ),
    allowHttpHosts: readHostList(env['VITE_ALLOW_HTTP_HOSTS']),
    tempAssetTtlMs: readPositiveInteger(
      env['VITE_TEMP_ASSET_TTL_MS'],
      DEFAULT_CONFIG.tempAssetTtlMs,
    ),
    retry: { ...DEFAULT_CONFIG.retry },
  };
}

function readPositiveInteger(value: unknown, fallback: number): number {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}

function readHostList(value: unknown): readonly string[] {
  if (typeof value !== 'string' || value.trim() === '') return [];
  return value
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter((host) => host.length > 0);
}
