/**
 * Platform policy detector.
 *
 * This module deliberately does NOT extract media from platform pages. It only
 * recognises well-known page hosts so the UI can explain — before any network
 * request — that SaveVideos will not guess undocumented endpoints or bypass
 * authentication, DRM or terms of service.
 */

import { looksLikeDirectMediaUrl } from './mime';

export interface PlatformDefinition {
  readonly id: string;
  readonly label: string;
  /** Hostnames (suffix match) that belong to this platform. */
  readonly hosts: readonly string[];
  readonly note: string;
}

export interface PlatformDetection {
  readonly id: string;
  readonly label: string;
  readonly isKnownPlatform: boolean;
  /** True when the URL looks like a page that would need extraction. */
  readonly requiresExtraction: boolean;
  readonly note: string | null;
}

const GENERIC_NOTE =
  'SaveVideos prepares direct media URLs only. It does not extract media from web pages, log in on your behalf, or bypass protections.';

export const PLATFORM_DEFINITIONS: readonly PlatformDefinition[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    hosts: ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'music.youtube.com'],
    note: 'YouTube page playback uses platform-specific, often protected delivery. SaveVideos does not extract YouTube pages or guess undocumented endpoints.',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    hosts: ['instagram.com', 'instagr.am'],
    note: 'Instagram post URLs are handled by the browser-only Instagram adapter. Stories and other Instagram paths are not supported; no private endpoints or login bypass are used.',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    hosts: ['tiktok.com'],
    note: 'TikTok pages rely on undocumented delivery APIs. SaveVideos does not extract them.',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    hosts: ['facebook.com', 'fb.watch', 'fb.com'],
    note: 'Facebook pages require authenticated, platform-specific extraction. SaveVideos does not support them.',
  },
  {
    id: 'x',
    label: 'X',
    hosts: ['x.com', 'twitter.com'],
    note: 'X/Twitter pages require authenticated, platform-specific extraction. SaveVideos does not support them.',
  },
  {
    id: 'vimeo',
    label: 'Vimeo',
    hosts: ['vimeo.com'],
    note: 'Vimeo page playback uses platform-specific manifests. SaveVideos only handles direct file URLs.',
  },
  {
    id: 'reddit',
    label: 'Reddit',
    hosts: ['reddit.com', 'redd.it'],
    note: 'Reddit posts are pages, not direct files. Open the media URL itself if it is publicly accessible and permitted.',
  },
  {
    id: 'soundcloud',
    label: 'SoundCloud',
    hosts: ['soundcloud.com'],
    note: 'SoundCloud streams are platform-specific and require authentication. SaveVideos does not support them.',
  },
  {
    id: 'twitch',
    label: 'Twitch',
    hosts: ['twitch.tv'],
    note: 'Twitch VODs use HLS manifests tied to platform authentication. SaveVideos does not support them.',
  },
  {
    id: 'dailymotion',
    label: 'Dailymotion',
    hosts: ['dailymotion.com', 'dai.ly'],
    note: 'Dailymotion page playback uses platform-specific delivery. SaveVideos only handles direct file URLs.',
  },
  {
    id: 'pinterest',
    label: 'Pinterest',
    hosts: ['pinterest.com', 'pin.it'],
    note: 'Pinterest pages are not direct media files. SaveVideos does not extract them.',
  },
];

export function detectPlatform(url: URL): PlatformDetection {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');

  for (const definition of PLATFORM_DEFINITIONS) {
    const matches = definition.hosts.some(
      (candidate) => host === candidate || host.endsWith(`.${candidate}`),
    );
    if (!matches) continue;

    const direct = looksLikeDirectMediaUrl(url.href);
    return {
      id: definition.id,
      label: definition.label,
      isKnownPlatform: true,
      requiresExtraction: !direct,
      note: direct
        ? `This is a direct media file on ${definition.label}'s infrastructure. It will be inspected like any direct URL.`
        : definition.note,
    };
  }

  return {
    id: 'generic',
    label: new URL(url.href).host,
    isKnownPlatform: false,
    requiresExtraction: false,
    note: null,
  };
}

export function unsupportedPlatformMessage(detection: PlatformDetection): string {
  if (detection.isKnownPlatform) {
    return detection.note ?? GENERIC_NOTE;
  }
  return GENERIC_NOTE;
}
