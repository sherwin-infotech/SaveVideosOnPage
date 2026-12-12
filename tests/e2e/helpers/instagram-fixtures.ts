import type { Page } from '@playwright/test';
import { FIXTURE_BYTES } from './media-fixtures';

/**
 * Deterministic Instagram fixtures. Every response is fulfilled by Playwright;
 * the tests never contact instagram.com or any real CDN.
 *
 * The page HTML mirrors the public metadata Instagram exposes (Open Graph and
 * embedded JSON). Media URLs point at same-origin fixture paths so the app can
 * exercise its real streaming pipeline.
 */
export const INSTAGRAM_SHORTCODE = 'DgvENhohMuK';
export const INSTAGRAM_PAGE_URL = `https://www.instagram.com/reel/${INSTAGRAM_SHORTCODE}/`;
export const INSTAGRAM_MEDIA_PREFIX = '/__fixtures__/instagram';

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

export interface InstagramFixtureOptions {
  /** Simulate Instagram refusing cross-origin reads of the post page. */
  readonly blockPage?: boolean;
  /** Simulate a readable page whose video CDN still refuses CORS. */
  readonly blockVideo?: boolean;
  /** Serve a two-item carousel instead of a single Reel. */
  readonly carousel?: boolean;
}

export interface InstagramFixture {
  readonly pageUrl: string;
  readonly embedUrl: string;
}

export async function installInstagramFixtures(
  page: Page,
  baseURL: string,
  options: InstagramFixtureOptions = {},
): Promise<InstagramFixture> {
  const base = baseURL.replace(/\/$/, '');
  const poster = `${base}${INSTAGRAM_MEDIA_PREFIX}/poster.png`;
  const clip = `${base}${INSTAGRAM_MEDIA_PREFIX}/clip.mp4`;
  const slideOne = `${base}${INSTAGRAM_MEDIA_PREFIX}/slide-1.png`;
  const slideTwoImage = `${base}${INSTAGRAM_MEDIA_PREFIX}/slide-2.png`;
  const slideTwoVideo = `${base}${INSTAGRAM_MEDIA_PREFIX}/slide-2.mp4`;

  const html = options.carousel
    ? `<!doctype html><html><head>
        <meta property="og:title" content="Fixture carousel" />
        <meta property="og:description" content="Two fixture slides" />
      </head><body>
        <script type="application/json">${JSON.stringify({
          xdt_shortcode_media: {
            is_video: false,
            carousel_media: [
              {
                is_video: false,
                display_url: slideOne,
                thumbnail_src: slideOne,
                width: 1080,
                height: 1080,
              },
              {
                is_video: true,
                video_url: slideTwoVideo,
                display_url: slideTwoImage,
                width: 1080,
                height: 1920,
              },
            ],
          },
        })}</script>
      </body></html>`
    : `<!doctype html><html><head>
        <meta property="og:title" content="Fixture Reel" />
        <meta property="og:description" content="A deterministic fixture for browser tests" />
        <meta property="og:image" content="${poster}" />
        <meta property="og:video" content="${clip}" />
      </head><body><p>Fixture post</p></body></html>`;

  await page.route('https://www.instagram.com/**', async (route) => {
    if (options.blockPage) {
      await route.abort('failed');
      return;
    }
    try {
      await route.fulfill({
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'access-control-allow-origin': '*',
        },
        body: html,
      });
    } catch {
      // The request may have been cancelled by the test.
    }
  });

  await page.route(`${base}${INSTAGRAM_MEDIA_PREFIX}/**`, async (route, request) => {
    const path = new URL(request.url()).pathname;
    const isVideo = path.endsWith('.mp4');

    if (isVideo && options.blockVideo) {
      await route.abort('failed');
      return;
    }

    const bytes = isVideo ? FIXTURE_BYTES : PNG_BYTES;
    const fileName = path.split('/').at(-1) ?? (isVideo ? 'clip.mp4' : 'poster.png');
    try {
      await route.fulfill({
        status: 200,
        headers: {
          'content-type': isVideo ? 'video/mp4' : 'image/png',
          'content-length': String(bytes.length),
          'accept-ranges': 'bytes',
          'content-disposition': `attachment; filename="${fileName}"`,
          'cache-control': 'no-store',
          'access-control-allow-origin': '*',
        },
        body: request.method() === 'HEAD' ? undefined : bytes,
      });
    } catch {
      // The request may have been cancelled by the test.
    }
  });

  return {
    pageUrl: INSTAGRAM_PAGE_URL,
    embedUrl: `https://www.instagram.com/reel/${INSTAGRAM_SHORTCODE}/embed/`,
  };
}
