import { describe, expect, it } from 'vitest';
import {
  instagramContentLabel,
  isInstagramHost,
  parseInstagramUrl,
} from '@/engines/instagram/url';

describe('Instagram URL recognition', () => {
  it('recognises a reel URL and normalises it to the canonical page and embed URLs', () => {
    const target = parseInstagramUrl(
      'https://www.instagram.com/reel/DgvENhohMuK/?utm_source=ig_web_copy_link',
    );

    expect(target).toEqual({
      pageUrl: 'https://www.instagram.com/reel/DgvENhohMuK/',
      embedUrl: 'https://www.instagram.com/reel/DgvENhohMuK/embed/',
      shortcode: 'DgvENhohMuK',
      contentType: 'reel',
      username: null,
    });
  });

  it('recognises /reels/, /p/ and /tv/ posts', () => {
    expect(parseInstagramUrl('https://www.instagram.com/reels/AbCdE12345/')).toMatchObject({
      contentType: 'reel',
      shortcode: 'AbCdE12345',
    });
    expect(parseInstagramUrl('https://www.instagram.com/p/CxYz-98765/')).toMatchObject({
      contentType: 'post',
      shortcode: 'CxYz-98765',
    });
    expect(parseInstagramUrl('https://www.instagram.com/tv/TvCode123/')).toMatchObject({
      contentType: 'tv',
      shortcode: 'TvCode123',
    });
  });

  it('accepts username-prefixed post URLs and mobile hosts', () => {
    const target = parseInstagramUrl(
      'https://m.instagram.com/instagram/p/C1a2B3c4D5e/',
    );

    expect(target).toMatchObject({
      contentType: 'post',
      shortcode: 'C1a2B3c4D5e',
      username: 'instagram',
      pageUrl: 'https://www.instagram.com/p/C1a2B3c4D5e/',
    });
  });

  it('rejects stories, profiles, explore pages and non-Instagram hosts', () => {
    expect(parseInstagramUrl('https://www.instagram.com/stories/instagram/123/')).toBeNull();
    expect(parseInstagramUrl('https://www.instagram.com/instagram/')).toBeNull();
    expect(parseInstagramUrl('https://www.instagram.com/explore/tags/cats/')).toBeNull();
    expect(parseInstagramUrl('https://www.instagram.com/')).toBeNull();
    expect(parseInstagramUrl('https://example.com/reel/DgvENhohMuK/')).toBeNull();
    expect(parseInstagramUrl('https://scontent.cdninstagram.com/v/t51/clip.mp4')).toBeNull();
  });

  it('rejects malformed schemes, shortcodes and reserved path prefixes', () => {
    expect(parseInstagramUrl('javascript:alert(1)')).toBeNull();
    expect(parseInstagramUrl('not a url')).toBeNull();
    expect(parseInstagramUrl('https://www.instagram.com/reel/abc/')).toBeNull();
    expect(parseInstagramUrl('https://www.instagram.com/reel/has space/')).toBeNull();
    expect(parseInstagramUrl('https://www.instagram.com/about/reel/DgvENhohMuK/')).toBeNull();
  });

  it('reports host and content labels', () => {
    expect(isInstagramHost('WWW.Instagram.com')).toBe(true);
    expect(isInstagramHost('instagram.com.evil.example')).toBe(false);
    expect(instagramContentLabel('reel')).toBe('Reel');
    expect(instagramContentLabel('post')).toBe('Post');
    expect(instagramContentLabel('tv')).toBe('IGTV video');
  });
});
