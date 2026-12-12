import { describe, expect, it } from 'vitest';
import {
  extractInstagramMetadata,
  normalizeMediaUrl,
} from '@/engines/instagram/extract';

const VIDEO_HTML = `<!doctype html>
<html><head>
  <meta property="og:title" content="A reel from Instagram" />
  <meta property="og:description" content="First line&#10;Second line" />
  <meta property="og:image" content="https://scontent.cdninstagram.com/thumb.jpg?oe=123&amp;oh=abc" />
  <meta property="og:video" content="https://instagram.fhyd14-3.fna.fbcdn.net/v/clip.mp4?bytestart=0&amp;byteend=100" />
</head><body></body></html>`;

describe('Instagram metadata extraction', () => {
  it('reads Open Graph title, caption, poster and video URLs', () => {
    const result = extractInstagramMetadata(VIDEO_HTML);

    expect(result.title).toBe('A reel from Instagram');
    expect(result.caption).toBe('First line\nSecond line');
    expect(result.thumbnailUrl).toBe(
      'https://scontent.cdninstagram.com/thumb.jpg?oe=123&oh=abc',
    );
    expect(result.candidates).toContainEqual({
      role: 'video',
      url: 'https://instagram.fhyd14-3.fna.fbcdn.net/v/clip.mp4?bytestart=0&byteend=100',
      thumbnailUrl: 'https://scontent.cdninstagram.com/thumb.jpg?oe=123&oh=abc',
      width: null,
      height: null,
    });
  });

  it('lists every carousel slide with its own media URL', () => {
    const html = `<html><head>
      <meta property="og:image" content="https://scontent.cdninstagram.com/poster.jpg" />
    </head><body>
      <script type="application/json">${JSON.stringify({
        xdt_shortcode_media: {
          is_video: false,
          carousel_media: [
            {
              is_video: false,
              display_url: 'https://scontent.cdninstagram.com/slide-1.jpg',
              thumbnail_src: 'https://scontent.cdninstagram.com/slide-1.jpg',
              width: 1080,
              height: 1350,
            },
            {
              is_video: true,
              video_url: 'https://instagram.fhyd14-3.fna.fbcdn.net/v/slide-2.mp4',
              display_url: 'https://scontent.cdninstagram.com/slide-2.jpg',
              width: 1080,
              height: 1920,
            },
          ],
        },
      })}</script>
    </body></html>`;

    const result = extractInstagramMetadata(html);
    const images = result.candidates.filter((candidate) => candidate.role === 'image');
    const videos = result.candidates.filter((candidate) => candidate.role === 'video');

    expect(images.map((candidate) => candidate.url)).toEqual([
      'https://scontent.cdninstagram.com/slide-1.jpg',
    ]);
    expect(videos).toHaveLength(1);
    expect(videos[0]).toMatchObject({
      url: 'https://instagram.fhyd14-3.fna.fbcdn.net/v/slide-2.mp4',
      thumbnailUrl: 'https://scontent.cdninstagram.com/slide-2.jpg',
      width: 1080,
      height: 1920,
    });
  });

  it('uses JSON-LD when Open Graph media tags are absent', () => {
    const html = `<html><head>
      <script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'VideoObject',
        'name': 'Post title',
        'thumbnailUrl': 'https://scontent.cdninstagram.com/jsonld.jpg',
        'contentUrl': 'https://scontent.cdninstagram.com/jsonld.mp4',
        'width': 720,
        'height': 1280,
      })}</script>
    </head></html>`;

    const result = extractInstagramMetadata(html);

    expect(result.candidates).toContainEqual({
      role: 'video',
      url: 'https://scontent.cdninstagram.com/jsonld.mp4',
      thumbnailUrl: 'https://scontent.cdninstagram.com/jsonld.jpg',
      width: 720,
      height: 1280,
    });
  });

  it('recovers escaped media URLs when the embedded JSON is truncated', () => {
    const html = `<html><body><script>window.__data = {
      "display_url":"https:\\/\\/scontent.cdninstagram.com\\/escaped.jpg?oe=1\\u0026oh=2",
      "video_url":"https:\\/\\/instagram.fhyd14-3.fna.fbcdn.net\\/v\\/escaped.mp4"
    };</script></body></html>`;

    const result = extractInstagramMetadata(html);

    expect(result.candidates.map((candidate) => candidate.url)).toEqual([
      'https://instagram.fhyd14-3.fna.fbcdn.net/v/escaped.mp4',
      'https://scontent.cdninstagram.com/escaped.jpg?oe=1&oh=2',
    ]);
  });

  it('returns an empty result instead of inventing media', () => {
    const result = extractInstagramMetadata(
      '<html><head><title>Login • Instagram</title></head><body>Sign in</body></html>',
    );

    expect(result.candidates).toEqual([]);
    expect(result.thumbnailUrl).toBeNull();
    expect(result.title).toBe('Login • Instagram');
  });

  it('normalises protocol-relative and escaped URLs, and refuses non-HTTP schemes', () => {
    expect(normalizeMediaUrl('//scontent.cdninstagram.com/a.jpg')).toBe(
      'https://scontent.cdninstagram.com/a.jpg',
    );
    expect(normalizeMediaUrl('data:image/png;base64,AAAA')).toBeNull();
    expect(normalizeMediaUrl('')).toBeNull();
  });
});
