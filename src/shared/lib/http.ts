import { AppError } from './errors';

export function createHttpError(status: number, statusText?: string): AppError {
  const hint =
    status === 401 || status === 403
      ? 'The source requires authentication or denies access. SaveVideos does not bypass authentication.'
      : status === 404 || status === 410
        ? 'The file may have been moved or removed.'
        : status === 429
          ? 'The source is rate limiting requests. Wait and try again.'
          : status >= 500
            ? 'The source reported a server error. Try again later.'
            : undefined;

  return new AppError(
    'http-error',
    `The source returned HTTP ${status}${statusText ? ` ${statusText}` : ''}.`,
    {
      httpStatus: status,
      retryable: status === 408 || status === 429 || status >= 500,
      ...(hint === undefined ? {} : { hint }),
    },
  );
}

export function parseContentLength(value: string | null): number | null {
  if (!value) return null;
  const first = value.split(',')[0]?.trim() ?? '';
  if (!/^\d+$/.test(first)) return null;
  const parsed = Number(first);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function parseContentRangeTotal(value: string | null): number | null {
  if (!value) return null;
  const match = /^bytes\s+(?:\d+-\d+|\*)\/(\d+|\*)$/i.exec(value.trim());
  if (!match) return null;
  const total = match[1];
  if (!total || total === '*') return null;
  const parsed = Number(total);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

/** Cancels a response body we will not consume, without surfacing errors. */
export async function discardResponseBody(response: Response): Promise<void> {
  if (!response.body) return;
  try {
    await response.body.cancel();
  } catch {
    // Already consumed or locked bodies are fine to ignore here.
  }
}
