import { AppError, isAbortError, isQuotaExceededError } from '@/shared/lib/errors';
import type { StorageWriteSession } from '../storage/types';

export interface ConsumeOptions {
  readonly stream: ReadableStream<Uint8Array>;
  readonly session: StorageWriteSession;
  readonly signal: AbortSignal;
  readonly maxBytes: number;
  readonly onChunk?: (bytesWritten: number) => void;
}

/**
 * Streams a response into storage chunk by chunk.
 *
 * No intermediate full-file buffer is created. The write session owns the
 * destination (OPFS, IndexedDB or bounded memory) and receives bytes
 * sequentially. Oversized payloads are stopped before the limit is exceeded.
 */
export class StreamingBufferManager {
  async consume(options: ConsumeOptions): Promise<number> {
    const { stream, session, signal, maxBytes, onChunk } = options;
    const reader = stream.getReader();
    let failed = false;

    try {
      while (true) {
        if (signal.aborted) {
          throw new AppError('cancelled', 'The download was cancelled.', {
            cause: signal.reason,
          });
        }

        let result: ReadableStreamReadResult<Uint8Array>;
        try {
          result = await reader.read();
        } catch (error) {
          failed = true;
          if (isAbortError(error) || signal.aborted) {
            throw new AppError('cancelled', 'The download was cancelled.', {
              cause: error,
            });
          }
          if (isQuotaExceededError(error)) {
            throw new AppError(
              'storage-quota',
              'The browser refused to store more data: the quota is exhausted.',
              { cause: error },
            );
          }
          throw new AppError(
            'network-error',
            'The media stream was interrupted before it completed.',
            { retryable: true, cause: error },
          );
        }

        if (result.done) break;

        const chunk = result.value;
        if (!(chunk instanceof Uint8Array)) {
          failed = true;
          throw new AppError(
            'integrity',
            'The response body yielded a value that is not a byte array.',
            { retryable: false },
          );
        }
        if (chunk.byteLength === 0) continue;

        if (session.bytesWritten + chunk.byteLength > maxBytes) {
          failed = true;
          throw new AppError(
            'size-limit',
            `The file exceeds the configured ${Math.round(
              maxBytes / (1024 * 1024),
            )} MB limit.`,
            {
              hint: 'The limit is set at build time. Nothing beyond the limit was kept.',
              retryable: false,
            },
          );
        }

        try {
          await session.write(chunk);
        } catch (error) {
          failed = true;
          if (isQuotaExceededError(error)) {
            throw new AppError(
              'storage-quota',
              'The browser ran out of storage while writing the file.',
              { cause: error },
            );
          }
          throw error;
        }
        onChunk?.(session.bytesWritten);
      }
    } finally {
      if (failed) {
        try {
          await reader.cancel();
        } catch {
          // The stream may already be errored.
        }
      }
      reader.releaseLock();
    }

    return session.bytesWritten;
  }
}
