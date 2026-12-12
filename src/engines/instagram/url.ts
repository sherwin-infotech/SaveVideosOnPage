/**
 * Instagram page URL recognition.
 *
 * This module only recognises public post URLs. Recognition is not extraction:
 * a Reel/post URL is a web page, not a media file, and the adapter reports that
 * distinction honestly.
 */

export type InstagramContentType = 'reel' | 'post' | 'tv';

export interface InstagramTarget {
  readonly pageUrl: string;
  readonly embedUrl: string;
  readonly shortcode: string;
  readonly contentType: InstagramContentType;
  readonly username: string | null;
}

const INSTAGRAM_HOSTS = new Set([
  'instagram.com',
  'www.instagram.com',
  'm.instagram.com',
  'instagr.am',
  'www.instagr.am',
]);

const RESERVED_PREFIXES = new Set([
  'about',
  'accounts',
  'api',
  'challenge',
  'developer',
  'direct',
  'directory',
  'explore',
  'legal',
  'p',
  'press',
  'privacy',
  'reel',
  'reels',
  'stories',
  'terms',
  'tv',
  'web',
]);

const SHORTCODE_PATTERN = /^[A-Za-z0-9_-]{5,32}$/;

export function isInstagramHost(host: string): boolean {
  return INSTAGRAM_HOSTS.has(host.toLowerCase());
}

/**
 * Parses `/reel/<code>`, `/reels/<code>`, `/p/<code>`, `/tv/<code>` and the
 * username-prefixed variants (`/<username>/reel/<code>`). Returns null for
 * every other Instagram URL, including stories and direct CDN links.
 */
export function parseInstagramUrl(raw: string): InstagramTarget | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!isInstagramHost(url.hostname)) return null;

  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2 || segments.length > 3) return null;

  let username: string | null = null;
  let typeSegment: string;
  let shortcode: string;

  if (segments.length === 2) {
    const [first, second] = segments;
    if (!first || !second) return null;
    typeSegment = first.toLowerCase();
    shortcode = second;
  } else {
    const [first, second, third] = segments;
    if (!first || !second || !third) return null;
    username = first;
    typeSegment = second.toLowerCase();
    shortcode = third;
    if (RESERVED_PREFIXES.has(username.toLowerCase())) return null;
  }

  const contentType = contentTypeFor(typeSegment);
  if (!contentType) return null;
  if (!SHORTCODE_PATTERN.test(shortcode)) return null;

  const pathSegment =
    contentType === 'reel' ? 'reel' : contentType === 'post' ? 'p' : 'tv';
  const pageUrl = `https://www.instagram.com/${pathSegment}/${shortcode}/`;
  return {
    pageUrl,
    embedUrl: `https://www.instagram.com/${pathSegment}/${shortcode}/embed/`,
    shortcode,
    contentType,
    username,
  };
}

export function instagramContentLabel(contentType: InstagramContentType): string {
  switch (contentType) {
    case 'reel':
      return 'Reel';
    case 'tv':
      return 'IGTV video';
    default:
      return 'Post';
  }
}

function contentTypeFor(segment: string): InstagramContentType | null {
  if (segment === 'reel' || segment === 'reels') return 'reel';
  if (segment === 'p') return 'post';
  if (segment === 'tv') return 'tv';
  return null;
}
