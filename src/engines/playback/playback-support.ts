/**
 * Playback capability detection for the built-in HTML preview.
 *
 * Preview support is intentionally separate from download support: a browser
 * can often play a cross-origin URL that it is not allowed to read via fetch.
 */

import type { MediaKind, PlaylistFormat } from '../inspection/mime';

export type PlaybackConfidence = 'probably' | 'maybe' | 'no';

export interface PlaybackSupport {
  readonly supported: boolean;
  readonly confidence: PlaybackConfidence;
  readonly reason: string | null;
}

export interface PlaybackProbeInput {
  readonly kind: MediaKind;
  readonly mimeType: string | null;
  readonly playlistFormat: PlaylistFormat | null;
}

export type CanPlayType = (mimeType: string) => string;

const PLAYABLE_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

export function detectPlaybackSupport(
  input: PlaybackProbeInput,
  canPlayType: CanPlayType,
): PlaybackSupport {
  if (input.kind === 'image') {
    if (input.mimeType && PLAYABLE_IMAGE_TYPES.has(input.mimeType)) {
      return { supported: true, confidence: 'probably', reason: null };
    }
    return {
      supported: false,
      confidence: 'no',
      reason: 'This image type cannot be displayed safely in the preview.',
    };
  }

  if (input.kind !== 'video' && input.kind !== 'audio') {
    if (input.kind === 'playlist') {
      return {
        supported: false,
        confidence: 'no',
        reason: 'Playlist files are not playable as a single file.',
      };
    }
    return {
      supported: false,
      confidence: 'no',
      reason: 'The file type could not be identified as playable media.',
    };
  }

  if (input.playlistFormat === 'hls') {
    const confidence = normalizeConfidence(canPlayType('application/vnd.apple.mpegurl'));
    return confidence === 'no'
      ? {
          supported: false,
          confidence: 'no',
          reason:
            'HLS playback is not natively supported by this browser. M0 does not include an HLS player adapter.',
        }
      : { supported: true, confidence, reason: null };
  }

  if (input.playlistFormat === 'dash') {
    const confidence = normalizeConfidence(canPlayType('application/dash+xml'));
    return confidence === 'no'
      ? {
          supported: false,
          confidence: 'no',
          reason:
            'DASH playback is not natively supported by this browser. M0 does not include a DASH player adapter.',
        }
      : { supported: true, confidence, reason: null };
  }

  if (!input.mimeType) {
    return {
      supported: false,
      confidence: 'no',
      reason: 'No MIME type was exposed, so the browser cannot choose a media pipeline.',
    };
  }

  const confidence = normalizeConfidence(canPlayType(input.mimeType));
  if (confidence === 'no') {
    return {
      supported: false,
      confidence,
      reason: `This browser reports that it cannot play ${input.mimeType}. The file may still be prepared and saved for another player.`,
    };
  }

  return { supported: true, confidence, reason: null };
}

function normalizeConfidence(value: string): PlaybackConfidence {
  if (value === 'probably') return 'probably';
  if (value === 'maybe') return 'maybe';
  return 'no';
}

export function previewElementFor(kind: MediaKind): 'video' | 'audio' | 'img' | null {
  if (kind === 'video' || kind === 'playlist') return 'video';
  if (kind === 'audio') return 'audio';
  if (kind === 'image') return 'img';
  return null;
}
