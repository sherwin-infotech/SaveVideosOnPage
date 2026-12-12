import {
  systemClock,
  systemScheduler,
  type Clock,
  type Scheduler,
} from '@/shared/lib/async';
import { AppError, isCancelled, toAppError } from '@/shared/lib/errors';
import { discardResponseBody } from '@/shared/lib/http';
import { formatBytes } from '@/shared/lib/format';
import { computeRetryDelay, isRetryableFailure } from './retry';
import { StreamingBufferManager } from './streaming-buffer';
import type {
  DirectFetcher,
  DownloadOrchestrator,
  DownloadProgress,
  DownloadRequest,
  DownloadResult,
  FetchedResponse,
} from './types';
import type { RetryPolicy } from './retry';
import type { StorageWriteSession } from '../storage/types';

export interface StreamingDownloadOrchestratorOptions {
  readonly fetcher: DirectFetcher;
  readonly clock?: Clock;
  readonly scheduler?: Scheduler;
  readonly progressIntervalMs?: number;
  readonly bufferManager?: StreamingBufferManager;
}

/**
 * Coordinates fetch, retry, resume, streaming writes and verification.
 *
 * Guarantees:
 * - progress bytes come from actual storage writes,
 * - a downloadable asset is returned only after the storage session closes,
 * - partial data is deleted on cancellation or terminal failure,
 * - range resume is used only when the source advertised support,
 * - straggling redirects are revalidated before bytes are consumed.
 */
export class StreamingDownloadOrchestrator implements DownloadOrchestrator {
  private readonly fetcher: DirectFetcher;
  private readonly clock: Clock;
  private readonly scheduler: Scheduler;
  private readonly progressIntervalMs: number;
  private readonly bufferManager: StreamingBufferManager;

  constructor(options: StreamingDownloadOrchestratorOptions) {
    this.fetcher = options.fetcher;
    this.clock = options.clock ?? systemClock;
    this.scheduler = options.scheduler ?? systemScheduler;
    this.progressIntervalMs = options.progressIntervalMs ?? 100;
    this.bufferManager = options.bufferManager ?? new StreamingBufferManager();
  }

  async start(request: DownloadRequest): Promise<DownloadResult> {
    const {
      source,
      storage,
      signal,
      hooks = {},
      assertFinalUrl,
      retryPolicy,
    } = request;

    const maxBytes = Math.max(1, Math.floor(request.maxBytes));
    const policy: RetryPolicy = {
      ...retryPolicy,
      maxAttempts: Math.max(1, Math.floor(retryPolicy.maxAttempts)),
    };

    if (source.expectedBytes !== null && source.expectedBytes > maxBytes) {
      throw sizeLimitError(maxBytes);
    }

    const warnings: string[] = [];
    let session: StorageWriteSession | null = null;
    let closed = false;
    let attempt = 0;
    let totalBytes = source.expectedBytes;
    let resumed = false;

    const connectionStart = { at: this.clock.now(), bytes: 0 };
    let lastProgressAt = Number.NEGATIVE_INFINITY;

    const emitProgress = (active: StorageWriteSession, force: boolean): void => {
      if (!hooks.onProgress) return;
      const now = this.clock.now();
      if (!force && now - lastProgressAt < this.progressIntervalMs) return;
      lastProgressAt = now;

      const received = active.bytesWritten;
      const percent =
        totalBytes !== null && totalBytes > 0
          ? Math.min(100, (received / totalBytes) * 100)
          : totalBytes === 0
            ? 0
            : null;
      const elapsedMs = Math.max(1, now - connectionStart.at);
      const transferred = Math.max(0, received - connectionStart.bytes);
      const rate = transferred > 0 ? transferred / (elapsedMs / 1000) : null;

      const progress: DownloadProgress = {
        receivedBytes: received,
        totalBytes,
        percent,
        rateBytesPerSecond: rate,
        resumedFromBytes: connectionStart.bytes,
      };
      hooks.onProgress?.(progress);
    };

    const beginSession = (): Promise<StorageWriteSession> =>
      storage.begin({
        name: source.fileName,
        mimeType: source.mimeType,
        expectedBytes: source.expectedBytes,
      });

    const resetSession = async (reason: string): Promise<StorageWriteSession> => {
      if (session) {
        try {
          await session.abort();
        } catch {
          // A failed partial write is already unusable.
        }
      }
      session = await beginSession();
      warnings.push(reason);
      hooks.onNotice?.(reason);
      return session;
    };

    const waitBeforeRetry = async (failedAttempt: number): Promise<void> => {
      const delay = computeRetryDelay(failedAttempt, policy);
      const seconds = Math.max(1, Math.round(delay / 1000));
      hooks.onNotice?.(
        `Connection problem. Retrying in ${seconds}s (attempt ${failedAttempt + 1} of ${policy.maxAttempts}).`,
      );
      try {
        await this.scheduler.sleep(delay, signal);
      } catch (error) {
        if (signal.aborted) {
          throw new AppError('cancelled', 'The download was cancelled.', {
            cause: error,
          });
        }
        throw error;
      }
    };

    try {
      session = await beginSession();
      let active = session;

      while (true) {
        if (signal.aborted) {
          throw new AppError('cancelled', 'The download was cancelled.', {
            cause: signal.reason,
          });
        }
        if (attempt >= policy.maxAttempts) {
          throw new AppError(
            'retry-exhausted',
            'The download could not be completed within the retry budget.',
            { retryable: true },
          );
        }

        attempt += 1;

        if (active.bytesWritten > 0 && !source.acceptRanges) {
          active = await resetSession(
            'The server does not support range requests; the partial file was discarded before retrying.',
          );
          continue;
        }

        const rangeStart = active.bytesWritten > 0 ? active.bytesWritten : undefined;
        connectionStart.at = this.clock.now();
        connectionStart.bytes = active.bytesWritten;

        hooks.onAttempt?.({
          attempt,
          maxAttempts: policy.maxAttempts,
          resumedFromBytes: active.bytesWritten,
        });

        let fetched: FetchedResponse;
        try {
          fetched = await this.fetcher.open({
            url: source.url,
            signal,
            ...(rangeStart === undefined ? {} : { rangeStart }),
          });
        } catch (error) {
          const appError = toAppError(error);
          if (isRetryableFailure(appError) && attempt < policy.maxAttempts) {
            await waitBeforeRetry(attempt);
            continue;
          }
          if (isRetryableFailure(appError)) {
            throw exhaustedError(appError, attempt);
          }
          throw appError;
        }

        try {
          assertFinalUrl(fetched.response.url || source.url);
        } catch (error) {
          await discardResponseBody(fetched.response);
          throw toAppError(error);
        }

        if (rangeStart !== undefined && !fetched.isPartial) {
          await discardResponseBody(fetched.response);
          if (fetched.totalBytes !== null) totalBytes = fetched.totalBytes;
          if (attempt >= policy.maxAttempts) {
            throw new AppError(
              'retry-exhausted',
              'The server ignored the resume request and no attempts remain.',
              { retryable: true },
            );
          }
          active = await resetSession(
            'The server ignored the resume request; the partial file was discarded and the download restarted.',
          );
          continue;
        }

        if (fetched.totalBytes !== null) totalBytes = fetched.totalBytes;
        if (totalBytes !== null && totalBytes > maxBytes) {
          await discardResponseBody(fetched.response);
          throw sizeLimitError(maxBytes);
        }

        if (rangeStart !== undefined && fetched.isPartial) {
          resumed = true;
          hooks.onNotice?.(
            `Resuming at ${formatBytes(rangeStart)} using a range request.`,
          );
        }

        hooks.onResponse?.({
          totalBytes,
          resumedFromBytes: rangeStart ?? 0,
        });
        emitProgress(active, true);

        let streamFailure: unknown = null;
        try {
          await this.bufferManager.consume({
            stream: fetched.response.body as ReadableStream<Uint8Array>,
            session: active,
            signal,
            maxBytes,
            onChunk: () => emitProgress(active, false),
          });
        } catch (error) {
          streamFailure = error;
        }

        const attemptBytes = active.bytesWritten - connectionStart.bytes;
        const shortAgainstRange =
          fetched.isPartial &&
          fetched.contentLength !== null &&
          attemptBytes < fetched.contentLength;

        if (streamFailure) {
          const appError = toAppError(streamFailure);
          if (isCancelled(appError) || signal.aborted) {
            throw new AppError('cancelled', 'The download was cancelled.', {
              cause: appError,
            });
          }
          if (isRetryableFailure(appError) && attempt < policy.maxAttempts) {
            if (!source.acceptRanges) {
              active = await resetSession(
                'The server does not support ranges; the partial file was discarded before retrying.',
              );
            }
            await waitBeforeRetry(attempt);
            continue;
          }
          if (isRetryableFailure(appError)) {
            throw exhaustedError(appError, attempt);
          }
          throw appError;
        }

        if (shortAgainstRange) {
          if (attempt < policy.maxAttempts) {
            if (!source.acceptRanges) {
              active = await resetSession(
                'The server closed the stream early and does not support ranges; restarting.',
              );
            } else {
              hooks.onNotice?.(
                'The server closed the stream early; attempting to resume.',
              );
            }
            await waitBeforeRetry(attempt);
            continue;
          }
          throw exhaustedError(
            new AppError(
              'integrity',
              'The server closed the stream before the declared range was complete.',
              { retryable: true },
            ),
            attempt,
          );
        }

        if (totalBytes !== null && active.bytesWritten !== totalBytes) {
          if (active.bytesWritten < totalBytes && attempt < policy.maxAttempts) {
            if (!source.acceptRanges) {
              active = await resetSession(
                'The transfer ended early and the server does not support ranges; restarting from the beginning.',
              );
            } else {
              hooks.onNotice?.(
                'The transfer ended early; attempting to resume from the received bytes.',
              );
            }
            await waitBeforeRetry(attempt);
            continue;
          }
          throw new AppError(
            'integrity',
            `The source sent ${active.bytesWritten.toLocaleString()} of ${totalBytes.toLocaleString()} bytes.`,
            {
              hint: 'The file was not marked ready. Retry to resume when the server supports range requests.',
              retryable: true,
            },
          );
        }

        emitProgress(active, true);
        hooks.onFinalizing?.();

        const asset = await active.close();
        closed = true;

        if (asset.size !== active.bytesWritten) {
          try {
            await storage.delete(asset.id);
          } catch {
            // Startup cleanup will remove an orphan.
          }
          throw new AppError(
            'integrity',
            'The stored file size did not match the bytes received. The asset was discarded.',
            { retryable: false },
          );
        }

        return {
          asset,
          bytesWritten: active.bytesWritten,
          totalBytes,
          resumed,
          warnings,
        };
      }
    } catch (error) {
      if (session && !closed) {
        try {
          await session.abort();
        } catch {
          // Best-effort cleanup; startup sweep handles leftovers.
        }
      }
      if (signal.aborted) {
        throw new AppError('cancelled', 'The download was cancelled.', {
          cause: error,
        });
      }
      throw toAppError(error);
    }
  }
}

function sizeLimitError(maxBytes: number): AppError {
  return new AppError(
    'size-limit',
    `The file exceeds the configured ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
    {
      hint: 'The limit is configured at build time. See docs/CONFIGURATION.md.',
      retryable: false,
    },
  );
}

function exhaustedError(lastError: AppError, attempts: number): AppError {
  return new AppError(
    'retry-exhausted',
    `The download stopped after ${attempts} attempt${attempts === 1 ? '' : 's'}: ${lastError.message}`,
    {
      retryable: true,
      ...(lastError.hint === undefined ? {} : { hint: lastError.hint }),
    },
  );
}

