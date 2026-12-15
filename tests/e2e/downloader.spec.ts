import { expect, test } from '@playwright/test';
import {
  FIXTURE_FILE_NAME,
  fixtureUrl,
  installMediaRoute,
} from './helpers/media-fixtures';

const LOCAL_BASE = 'http://127.0.0.1:4173';

test.describe('URL safety', () => {
  test('rejects dangerous protocols before any network request', async ({ page }) => {
    let requested = false;
    page.on('request', (request) => {
      if (!request.url().startsWith('http://127.0.0.1')) requested = true;
    });

    await page.goto('/');
    await page.getByLabel('Media URL').fill('javascript:alert(1)');
    await page.getByRole('button', { name: 'Inspect' }).click();

    await expect(page.getByText('That link is not usable').first()).toBeVisible();
    await expect(page.getByText(/Only HTTPS URLs are supported/i).first()).toBeVisible();
    expect(requested).toBe(false);
  });

  test('rejects plain HTTP for non-allowlisted hosts', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Media URL').fill('http://example.com/video.mp4');
    await page.getByRole('button', { name: 'Inspect' }).click();

    await expect(page.getByText('That link is not usable').first()).toBeVisible();
    await expect(page.getByText(/Plain HTTP is blocked/i).first()).toBeVisible();
  });

  test('rejects private network and cloud metadata destinations', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Media URL').fill('https://169.254.169.254/latest/meta-data/');
    await page.getByRole('button', { name: 'Inspect' }).click();

    await expect(page.getByText('That link is not usable').first()).toBeVisible();
    await expect(page.getByText(/link-local and reserved/i).first()).toBeVisible();
  });

  test('refuses platform pages instead of guessing media endpoints', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));

    await page.goto('/');
    await page.getByLabel('Media URL').fill('https://www.youtube.com/watch?v=abc123');
    await page.getByRole('button', { name: 'Inspect' }).click();

    await expect(page.getByText('This source is not supported').first()).toBeVisible();
    await expect(page.getByText(/does not extract/i).first()).toBeVisible();
    // The refusal is local policy: no request may reach the platform.
    expect(requests.some((url) => url.includes('youtube.com'))).toBe(false);
  });
});

test.describe('direct media pipeline', () => {
  test('inspects, buffers, verifies and delivers a complete file', async ({
    page,
    baseURL,
  }) => {
    await installMediaRoute(page);
    await page.goto('/');
    await page.getByLabel('Media URL').fill(fixtureUrl(baseURL ?? LOCAL_BASE));
    await page.getByRole('button', { name: 'Inspect' }).click();

    // Inspection plus automatic preparation must end in a truthful ready state.
    await expect(page.getByRole('heading', { name: 'Ready to download' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(FIXTURE_FILE_NAME).first()).toBeVisible();
    await expect(page.getByText('64 KB').first()).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(FIXTURE_FILE_NAME);

    await expect(page.getByRole('heading', { name: 'Completed' })).toBeVisible();
    await expect(page.getByText(/Handed to the browser download manager/i)).toBeVisible();

    // The completed download is recorded in history using metadata only.
    await page
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('link', { name: 'History' })
      .click();
    await expect(page).toHaveURL(/#\/history$/);
    await expect(
      page.getByRole('heading', { name: 'Download history', level: 1 }),
    ).toBeVisible();
    await expect(page.getByText(FIXTURE_FILE_NAME, { exact: true })).toBeVisible();
    await expect(page.getByText('127.0.0.1:4173', { exact: true })).toBeVisible();
  });

  test('keeps preview-only sources previewable but not downloadable', async ({
    page,
    baseURL,
  }) => {
    // Simulate a server whose bytes cannot be read (CORS/opaque response).
    await installMediaRoute(page, { abort: true });
    await page.goto('/');
    await page.getByLabel('Media URL').fill(fixtureUrl(baseURL ?? LOCAL_BASE));
    await page.getByRole('button', { name: 'Inspect' }).click();

    await expect(page.getByRole('heading', { name: 'Preview available' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText('Preview only', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Prepare' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Download' })).toHaveCount(0);
  });

  test('cancels buffering and deletes partial data', async ({ page, baseURL }) => {
    await installMediaRoute(page, { delayGetMs: 5_000 });
    await page.goto('/');
    await page.getByLabel('Media URL').fill(fixtureUrl(baseURL ?? LOCAL_BASE));
    await page.getByRole('button', { name: 'Inspect' }).click();

    const cancel = page.getByRole('button', { name: 'Cancel' });
    await expect(cancel).toBeVisible({ timeout: 20_000 });
    await cancel.click();

    await expect(page.getByRole('heading', { name: 'Cancelled' })).toBeVisible();
    await expect(page.getByText(/Nothing partial was kept/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download' })).toHaveCount(0);
  });

  test('starts manual preparation only when automatic preparation is off', async ({
    page,
    baseURL,
  }) => {
    await installMediaRoute(page);
    await page.goto('/#/settings');
    await page
      .getByRole('switch', { name: 'Prepare automatically after inspection' })
      .click();

    await page
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('link', { name: 'Download' })
      .click();
    await page.getByLabel('Media URL').fill(fixtureUrl(baseURL ?? LOCAL_BASE));
    await page.getByRole('button', { name: 'Inspect' }).click();

    await expect(page.getByRole('heading', { name: 'Preview available' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole('button', { name: 'Prepare' })).toBeVisible();

    await page.getByRole('button', { name: 'Prepare' }).click();
    await expect(page.getByRole('heading', { name: 'Ready to download' })).toBeVisible({
      timeout: 20_000,
    });
  });

  test('clears a completed workspace without keeping the prepared file', async ({
    page,
    baseURL,
  }) => {
    await installMediaRoute(page);
    await page.goto('/');
    await page.getByLabel('Media URL').fill(fixtureUrl(baseURL ?? LOCAL_BASE));
    await page.getByRole('button', { name: 'Inspect' }).click();
    await expect(page.getByRole('heading', { name: 'Ready to download' })).toBeVisible({
      timeout: 20_000,
    });

    await page.getByRole('button', { name: 'Clear workspace' }).click();
    await expect(page.getByRole('heading', { name: 'Ready to download' })).toHaveCount(0);
    await expect(page.getByText('How it works', { exact: true })).toBeVisible();
  });
});
