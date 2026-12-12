/**
 * Filename hygiene for downloads.
 *
 * Media servers control `Content-Disposition`, so every suggested filename is
 * treated as untrusted input: path separators, control characters, bidirectional
 * overrides and Windows-reserved names are removed or neutralised.
 */

const WINDOWS_RESERVED = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

const MAX_FILENAME_LENGTH = 120;

export function sanitizeFileName(
  candidate: string | null | undefined,
  fallback = 'savevideos-download',
): string {
  if (!candidate) return fallback;

  let name = candidate
    // Drop control characters and bidi overrides.
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '');

  if (name.length === 0) return fallback;

  const lastDot = name.lastIndexOf('.');
  const base = lastDot > 0 ? name.slice(0, lastDot) : name;
  const extension = lastDot > 0 ? name.slice(lastDot) : '';

  if (WINDOWS_RESERVED.has(base.toLowerCase())) {
    name = `${base}-file${extension}`;
  }

  if (name.length > MAX_FILENAME_LENGTH) {
    const maxBase = Math.max(1, MAX_FILENAME_LENGTH - extension.length);
    name = `${name.slice(0, maxBase)}${extension.slice(0, 16)}`;
  }

  return name.length > 0 ? name : fallback;
}

/**
 * Parses RFC 6266 `Content-Disposition`. Supports quoted `filename` and
 * RFC 5987 `filename*`; the extended form wins when both are present.
 */
export function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;

  const extended = /filename\*\s*=\s*([^;]+)/i.exec(header);
  if (extended?.[1]) {
    const value = extended[1].trim().replace(/^"|"$/g, '');
    const parts = value.split("''");
    if (parts.length === 2 && parts[1]) {
      const charset = (parts[0] ?? '').trim().toLowerCase();
      try {
        if (charset === '' || charset === 'utf-8' || charset === 'utf8') {
          return safeDecodeURIComponent(parts[1]);
        }
        return safeDecodeURIComponent(parts[1]);
      } catch {
        // fall through to the quoted filename below
      }
    }
  }

  const quoted = /filename\s*=\s*"([^"]*)"/i.exec(header);
  if (quoted?.[1] !== undefined) {
    return quoted[1].trim() || null;
  }

  const unquoted = /filename\s*=\s*([^;]+)/i.exec(header);
  if (unquoted?.[1] !== undefined) {
    return unquoted[1].trim() || null;
  }

  return null;
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Derives a conservative filename from a URL path, if it has one. */
export function filenameFromUrl(url: string, fallback: string): string {
  try {
    const pathname = new URL(url).pathname;
    const segment = pathname.split('/').filter(Boolean).pop();
    if (!segment) return fallback;
    return sanitizeFileName(decodeURIComponent(segment), fallback);
  } catch {
    return fallback;
  }
}
