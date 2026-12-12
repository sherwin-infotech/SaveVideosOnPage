import type { Page } from '@playwright/test';

/**
 * Local, same-origin media fixtures. E2E tests never contact real websites;
 * every media response is served by Playwright from these deterministic bytes.
 */
export const FIXTURE_PATH = '/__fixtures__/clip.mp4';
export const FIXTURE_FILE_NAME = 'clip.mp4';

export const FIXTURE_BYTES: Buffer = (() => {
  const size = 64 * 1024;
  const buffer = Buffer.alloc(size);
  // A repeating, non-zero pattern keeps the body easy to verify while making
  // it obvious that these are synthetic test bytes rather than a real video.
  for (let index = 0; index < size; index += 1) {
    buffer[index] = index % 251;
  }
  return buffer;
})();

export function fixtureUrl(baseURL: string): string {
  return new URL(FIXTURE_PATH, baseURL).toString();
}

export interface MediaRouteOptions {
  /** Delay the GET response so tests can exercise cancellation. */
  readonly delayGetMs?: number;
  /** Abort every request to simulate a CORS/network failure. */
  readonly abort?: boolean;
}

export async function installMediaRoute(
  page: Page,
  options: MediaRouteOptions = {},
): Promise<void> {
  await page.route('**/__fixtures__/**', async (route, request) => {
    if (options.abort) {
      await route.abort('failed');
      return;
    }
    if (request.method() === 'GET' && options.delayGetMs) {
      await new Promise((resolve) => setTimeout(resolve, options.delayGetMs));
    }
    try {
      await route.fulfill({
        status: 200,
        headers: {
          'content-type': 'video/mp4',
          'content-length': String(FIXTURE_BYTES.length),
          'accept-ranges': 'bytes',
          'content-disposition': `attachment; filename="${FIXTURE_FILE_NAME}"`,
          'cache-control': 'no-store',
        },
        body: request.method() === 'HEAD' ? undefined : FIXTURE_BYTES,
      });
    } catch {
      // The request may have been cancelled by the test.
    }
  });
}
