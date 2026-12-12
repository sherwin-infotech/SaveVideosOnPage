/**
 * MIME / format detection.
 *
 * The Content-Type header is authoritative when it is specific. URL and
 * Content-Disposition extensions are fallbacks for generic headers such as
 * application/octet-stream. Playlist formats are detected explicitly so M0 can
 * refuse them honestly instead of pretending they are plain files.
 */

export type MediaKind = 'video' | 'audio' | 'image' | 'playlist' | 'page' | 'unknown';

export type PlaylistFormat = 'hls' | 'dash';

export interface MimeDetection {
  /** Specific MIME type when one could be determined. */
  readonly mimeType: string | null;
  readonly kind: MediaKind;
  readonly extension: string | null;
  readonly playlistFormat: PlaylistFormat | null;
  readonly source: 'header' | 'extension' | 'none';
  readonly warnings: readonly string[];
}

interface TypeDefinition {
  readonly mime: string;
  readonly kind: Exclude<MediaKind, 'playlist' | 'page' | 'unknown'>;
  readonly extension: string;
  readonly playlistFormat?: PlaylistFormat;
}

const GENERIC_MIME_TYPES = new Set([
  'application/octet-stream',
  'binary/octet-stream',
  'application/unknown',
  'application/binary',
  'application/force-download',
  'application/download',
]);

const TYPE_DEFINITIONS: readonly TypeDefinition[] = [
  { mime: 'video/mp4', kind: 'video', extension: 'mp4' },
  { mime: 'video/webm', kind: 'video', extension: 'webm' },
  { mime: 'video/ogg', kind: 'video', extension: 'ogv' },
  { mime: 'video/quicktime', kind: 'video', extension: 'mov' },
  { mime: 'video/x-matroska', kind: 'video', extension: 'mkv' },
  { mime: 'video/mpeg', kind: 'video', extension: 'mpeg' },
  { mime: 'video/x-msvideo', kind: 'video', extension: 'avi' },
  { mime: 'video/mp2t', kind: 'video', extension: 'ts' },
  { mime: 'audio/mpeg', kind: 'audio', extension: 'mp3' },
  { mime: 'audio/mp4', kind: 'audio', extension: 'm4a' },
  { mime: 'audio/aac', kind: 'audio', extension: 'aac' },
  { mime: 'audio/ogg', kind: 'audio', extension: 'ogg' },
  { mime: 'audio/opus', kind: 'audio', extension: 'opus' },
  { mime: 'audio/wav', kind: 'audio', extension: 'wav' },
  { mime: 'audio/x-wav', kind: 'audio', extension: 'wav' },
  { mime: 'audio/flac', kind: 'audio', extension: 'flac' },
  { mime: 'audio/webm', kind: 'audio', extension: 'weba' },
  { mime: 'image/png', kind: 'image', extension: 'png' },
  { mime: 'image/jpeg', kind: 'image', extension: 'jpg' },
  { mime: 'image/webp', kind: 'image', extension: 'webp' },
  { mime: 'image/gif', kind: 'image', extension: 'gif' },
  { mime: 'image/avif', kind: 'image', extension: 'avif' },
  {
    mime: 'application/vnd.apple.mpegurl',
    kind: 'video',
    extension: 'm3u8',
    playlistFormat: 'hls',
  },
  {
    mime: 'application/x-mpegurl',
    kind: 'video',
    extension: 'm3u8',
    playlistFormat: 'hls',
  },
  {
    mime: 'audio/mpegurl',
    kind: 'audio',
    extension: 'm3u8',
    playlistFormat: 'hls',
  },
  {
    mime: 'application/dash+xml',
    kind: 'video',
    extension: 'mpd',
    playlistFormat: 'dash',
  },
];

const BY_MIME = new Map(TYPE_DEFINITIONS.map((definition) => [definition.mime, definition]));
const BY_EXTENSION = new Map(
  TYPE_DEFINITIONS.map((definition) => [definition.extension, definition]),
);

export const MEDIA_EXTENSIONS: ReadonlySet<string> = new Set(BY_EXTENSION.keys());

export function detectMime(input: {
  readonly contentType: string | null;
  readonly url: string;
  readonly fileName?: string | null;
}): MimeDetection {
  const warnings: string[] = [];
  const header = normalizeMimeType(input.contentType);
  const extension = extensionFromUrl(input.url) ?? extensionFromName(input.fileName ?? null);

  if (extension === 'm3u8' || extension === 'mpd') {
    const definition = BY_EXTENSION.get(extension);
    if (definition?.playlistFormat) {
      return {
        mimeType: header ?? definition.mime,
        kind: 'playlist',
        extension,
        playlistFormat: definition.playlistFormat,
        source: header ? 'header' : 'extension',
        warnings,
      };
    }
  }

  if (header === 'text/html' || header === 'application/xhtml+xml') {
    return {
      mimeType: header,
      kind: 'page',
      extension,
      playlistFormat: null,
      source: 'header',
      warnings,
    };
  }

  if (header && !GENERIC_MIME_TYPES.has(header)) {
    const byMime = BY_MIME.get(header);
    if (byMime) {
      if (extension && extension !== byMime.extension && isIncompatible(extension, byMime)) {
        warnings.push(
          `The response advertises ${header} but the URL ends in .${extension}. The Content-Type header is used.`,
        );
      }
      return {
        mimeType: header,
        kind: byMime.playlistFormat ? 'playlist' : byMime.kind,
        extension: byMime.extension,
        playlistFormat: byMime.playlistFormat ?? null,
        source: 'header',
        warnings,
      };
    }

    // A specific header we do not know. Fall back to the extension for media
    // recognition, but keep the truthful MIME value for display.
    if (extension) {
      const byExtension = BY_EXTENSION.get(extension);
      if (byExtension && byExtension.kind === kindFromMime(header)) {
        return {
          mimeType: header,
          kind: byExtension.playlistFormat ? 'playlist' : byExtension.kind,
          extension,
          playlistFormat: byExtension.playlistFormat ?? null,
          source: 'header',
          warnings,
        };
      }
    }

    return {
      mimeType: header,
      kind: kindFromMime(header),
      extension,
      playlistFormat: null,
      source: 'header',
      warnings,
    };
  }

  if (extension) {
    const byExtension = BY_EXTENSION.get(extension);
    if (byExtension) {
      if (header && GENERIC_MIME_TYPES.has(header)) {
        warnings.push(
          `The source sent a generic ${header} header; the format was inferred from .${extension}.`,
        );
      }
      return {
        mimeType: byExtension.mime,
        kind: byExtension.playlistFormat ? 'playlist' : byExtension.kind,
        extension: byExtension.extension,
        playlistFormat: byExtension.playlistFormat ?? null,
        source: 'extension',
        warnings,
      };
    }
  }

  return {
    mimeType: header,
    kind: 'unknown',
    extension,
    playlistFormat: null,
    source: header ? 'header' : 'none',
    warnings,
  };
}

export function normalizeMimeType(contentType: string | null | undefined): string | null {
  if (!contentType) return null;
  const value = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return value.length > 0 ? value : null;
}

export function extensionFromUrl(url: string): string | null {
  try {
    const pathname = new URL(url).pathname;
    const segment = pathname.split('/').filter(Boolean).pop() ?? '';
    const match = /\.([a-z0-9]{1,8})$/i.exec(segment);
    return match?.[1]?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

export function extensionFromName(name: string | null): string | null {
  if (!name) return null;
  const match = /\.([a-z0-9]{1,8})$/i.exec(name.trim());
  return match?.[1]?.toLowerCase() ?? null;
}

/** True when a URL looks like a direct media/playlist file (used by platform policy). */
export function looksLikeDirectMediaUrl(url: string): boolean {
  const extension = extensionFromUrl(url);
  return extension !== null && MEDIA_EXTENSIONS.has(extension);
}

function kindFromMime(mime: string): MediaKind {
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'page';
  return 'unknown';
}

function isIncompatible(extension: string, definition: TypeDefinition): boolean {
  const byExtension = BY_EXTENSION.get(extension);
  if (!byExtension) return false;
  return byExtension.kind !== definition.kind;
}
