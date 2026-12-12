/**
 * Domain error model.
 *
 * Engines throw typed `AppError`s with user-facing messages and recovery
 * hints. UI code never has to interpret raw `TypeError`s from `fetch`.
 */

export type AppErrorCode =
  | 'invalid-url'
  | 'blocked-destination'
  | 'cors-blocked'
  | 'network-error'
  | 'timeout'
  | 'http-error'
  | 'unsupported-source'
  | 'unsupported-media'
  | 'unplayable-media'
  | 'preview-only'
  | 'storage-unavailable'
  | 'storage-quota'
  | 'storage-write'
  | 'size-limit'
  | 'integrity'
  | 'cancelled'
  | 'retry-exhausted'
  | 'delivery-failed'
  | 'unknown';

export interface AppErrorInfo {
  readonly code: AppErrorCode;
  readonly title: string;
  readonly message: string;
  readonly hint?: string;
  readonly retryable: boolean;
  readonly httpStatus?: number;
}

export interface AppErrorOptions {
  readonly hint?: string;
  readonly retryable?: boolean;
  readonly httpStatus?: number;
  readonly cause?: unknown;
}

const TITLES: Record<AppErrorCode, string> = {
  'invalid-url': 'That link is not usable',
  'blocked-destination': 'Destination blocked for safety',
  'cors-blocked': 'The source does not permit browser access',
  'network-error': 'Network request failed',
  timeout: 'The source took too long to respond',
  'http-error': 'The source rejected the request',
  'unsupported-source': 'This source is not supported',
  'unsupported-media': 'This file type cannot be handled here',
  'unplayable-media': 'Preview is not available for this file',
  'preview-only': 'Preview only',
  'storage-unavailable': 'No usable browser storage',
  'storage-quota': 'Not enough storage space',
  'storage-write': 'Writing the file to storage failed',
  'size-limit': 'The file exceeds the configured limit',
  integrity: 'The download finished incompletely',
  cancelled: 'Operation cancelled',
  'retry-exhausted': 'The download could not be recovered',
  'delivery-failed': 'Saving the file failed',
  unknown: 'Something went wrong',
};

const DEFAULT_HINTS: Partial<Record<AppErrorCode, string>> = {
  'cors-blocked':
    'The server does not allow cross-origin reads in the browser. SaveVideos will not bypass CORS with a proxy. Preview may still work when the browser can play the URL directly.',
  'blocked-destination':
    'SaveVideos only contacts public HTTPS destinations. Localhost, private networks and link-local addresses are blocked.',
  'storage-quota':
    'Free up space in this browser or choose a smaller file. Temporary data from this operation was removed.',
  'storage-unavailable':
    'Your browser blocks the storage APIs SaveVideos needs. Try a current version of Chrome, Edge, Firefox or Safari, and leave private browsing mode.',
  'size-limit':
    'Large files require a higher limit, which is configured at build time. See docs/CONFIGURATION.md.',
  'unsupported-source':
    'SaveVideos intentionally does not extract media from platform pages or protected streams. Use a direct media URL that you are allowed to access.',
  'preview-only':
    'The browser can play this URL directly, but the server does not permit reading its bytes for a downloadable file.',
  'retry-exhausted':
    'The connection kept failing. Try again, or cancel and check the source in a new browser tab.',
};

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly hint: string | undefined;
  readonly retryable: boolean;
  readonly httpStatus: number | undefined;

  constructor(code: AppErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.hint = options.hint ?? DEFAULT_HINTS[code];
    this.retryable = options.retryable ?? false;
    this.httpStatus = options.httpStatus;
  }

  toInfo(): AppErrorInfo {
    const info: {
      code: AppErrorCode;
      title: string;
      message: string;
      retryable: boolean;
      hint?: string;
      httpStatus?: number;
    } = {
      code: this.code,
      title: TITLES[this.code],
      message: this.message,
      retryable: this.retryable,
    };
    if (this.hint !== undefined) info.hint = this.hint;
    if (this.httpStatus !== undefined) info.httpStatus = this.httpStatus;
    return info;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function toAppError(error: unknown): AppError {
  if (isAppError(error)) return error;
  if (isQuotaExceededError(error)) {
    return new AppError(
      'storage-quota',
      'The browser refused to store more data: the storage quota is exhausted.',
      { cause: error, retryable: false },
    );
  }
  if (isAbortError(error)) {
    return new AppError('cancelled', 'The operation was cancelled.', {
      cause: error,
    });
  }
  const message =
    error instanceof Error && error.message.trim().length > 0
      ? error.message
      : 'An unexpected error occurred.';
  return new AppError('unknown', message, { cause: error, retryable: true });
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

export function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = 'name' in error ? String(error.name) : '';
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    (name === 'DOMException' && 'code' in error && Number(error.code) === 22)
  );
}

export function isCancelled(error: unknown): boolean {
  return isAppError(error) && error.code === 'cancelled';
}
