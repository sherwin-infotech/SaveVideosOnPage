import { AppError, isAbortError } from '@/shared/lib/errors';
import {
  createHttpError,
  discardResponseBody,
  parseContentLength,
  parseContentRangeTotal,
} from '@/shared/lib/http';
import type { DirectFetcher, FetchedResponse } from './types';

/**
 * Opens the media response as a stream. Fetch is always CORS mode with
 * credentials omitted and redirects followed; the caller revalidates the final
 * URL before consuming any bytes.
 */
export class HttpDirectFetcher implements DirectFetcher {
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = fetch) {
    this.fetchImpl = fetchImpl.bind(globalThis);
  }

  async open(input: {
    readonly url: string;
    readonly signal: AbortSignal;
    readonly rangeStart?: number;
  }): Promise<FetchedResponse> {
    const headers: Record<string, string> = {};
    if (input.rangeStart !== undefined && input.rangeStart > 0) {
      headers['Range'] = `bytes=${input.rangeStart}-`;
    }

    let response: Response;
    try {
      response = await this.fetchImpl(input.url, {
        method: 'GET',
        headers,
        mode: 'cors',
        credentials: 'omit',
        redirect: 'follow',
        cache: 'no-store',
        signal: input.signal,
      });
    } catch (error) {
      if (isAbortError(error) && input.signal.aborted) {
        throw new AppError('cancelled', 'The download was cancelled.', { cause: error });
      }
      throw new AppError(
        'network-error',
        'The download request could not be started.',
        {
          hint: 'The server may block cross-origin reads (CORS) or the connection failed. SaveVideos does not bypass CORS with a proxy.',
          retryable: true,
          cause: error,
        },
      );
    }

    if (response.type === 'opaque') {
      await discardResponseBody(response);
      throw new AppError(
        'cors-blocked',
        'The browser returned an opaque response, so the media bytes cannot be read.',
      );
    }

    if (!response.ok) {
      const error = createHttpError(response.status, response.statusText);
      await discardResponseBody(response);
      throw error;
    }

    if (!response.body) {
      throw new AppError(
        'network-error',
        'The response does not expose a readable body. Streaming is unavailable for this response.',
        { retryable: false },
      );
    }

    const contentRangeTotal = parseContentRangeTotal(
      response.headers.get('content-range'),
    );
    const declaredLength = parseContentLength(response.headers.get('content-length'));
    const isPartial = response.status === 206;

    return {
      response,
      isPartial,
      totalBytes: contentRangeTotal ?? (isPartial ? null : declaredLength),
      contentLength: declaredLength,
    };
  }
}
