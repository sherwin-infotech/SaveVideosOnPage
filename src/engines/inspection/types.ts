import type { Clock } from '@/shared/lib/async';
import type { MediaKind, MimeDetection, PlaylistFormat } from './mime';
import type { PlaybackSupport } from '../playback/playback-support';
import type { PlatformDetection } from './platform';
import type { UrlPolicyOptions } from './url-policy';

export type RangeSupport = 'supported' | 'unsupported' | 'unknown';

export interface MediaInspection {
  readonly requestedUrl: string;
  readonly finalUrl: string;
  readonly host: string;
  readonly platform: PlatformDetection;
  readonly mime: MimeDetection;
  readonly kind: MediaKind;
  readonly playlistFormat: PlaylistFormat | null;
  /** True when the bytes can be read via CORS (required for buffering). */
  readonly accessible: boolean;
  readonly contentLength: number | null;
  readonly rangeSupport: RangeSupport;
  readonly acceptRanges: boolean;
  readonly fileName: string;
  readonly contentDisposition: string | null;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly playback: PlaybackSupport;
  readonly responseStatus: number | null;
  readonly warnings: readonly string[];
  readonly inspectedAt: number;
}

export interface MediaInspectorOptions {
  readonly fetchImpl?: typeof fetch;
  readonly policy: UrlPolicyOptions;
  readonly timeoutMs: number;
  readonly clock: Clock;
  readonly canPlayType: (mimeType: string) => string;
}

export interface InspectOptions {
  readonly signal?: AbortSignal;
}

export interface MediaInspector {
  inspect(rawUrl: string, options?: InspectOptions): Promise<MediaInspection>;
}
