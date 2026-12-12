import type { RetryPolicy } from './retry';
import type { StorageAdapter, StoredAsset } from '../storage/types';

export interface DownloadSource {
  readonly url: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly expectedBytes: number | null;
  readonly acceptRanges: boolean;
}

export interface DownloadProgress {
  readonly receivedBytes: number;
  readonly totalBytes: number | null;
  /** Null when the total is unknown — never fabricated. */
  readonly percent: number | null;
  readonly rateBytesPerSecond: number | null;
  readonly resumedFromBytes: number;
}

export interface DownloadHooks {
  onProgress?(progress: DownloadProgress): void;
  onAttempt?(info: {
    readonly attempt: number;
    readonly maxAttempts: number;
    readonly resumedFromBytes: number;
  }): void;
  onResponse?(info: {
    readonly totalBytes: number | null;
    readonly resumedFromBytes: number;
  }): void;
  onFinalizing?(): void;
  onNotice?(message: string): void;
}

export interface DownloadRequest {
  readonly source: DownloadSource;
  readonly storage: StorageAdapter;
  readonly signal: AbortSignal;
  readonly hooks?: DownloadHooks;
  readonly maxBytes: number;
  readonly retryPolicy: RetryPolicy;
  /** Revalidates the URL the browser actually reached before reading bytes. */
  readonly assertFinalUrl: (finalUrl: string) => void;
}

export interface DownloadResult {
  readonly asset: StoredAsset;
  readonly bytesWritten: number;
  readonly totalBytes: number | null;
  readonly resumed: boolean;
  readonly warnings: readonly string[];
}

export interface FetchedResponse {
  readonly response: Response;
  readonly isPartial: boolean;
  readonly totalBytes: number | null;
  readonly contentLength: number | null;
}

export interface DirectFetcher {
  open(input: {
    readonly url: string;
    readonly signal: AbortSignal;
    readonly rangeStart?: number;
  }): Promise<FetchedResponse>;
}

export interface DownloadOrchestrator {
  start(request: DownloadRequest): Promise<DownloadResult>;
}
