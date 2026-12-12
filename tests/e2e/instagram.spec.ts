import { expect, test } from '@playwright/test';
import {
  INSTAGRAM_PAGE_URL,
  installInstagramFixtures,
} from './helpers/instagram-fixtures';

const LOCAL_BASE = 'http://127.0.0.1:4173';

async function inspectInstagram(page: Parameters<typeof installInstagramFixtures>[0]) {
  await page.goto('/');
  await page.getByLabel('Media URL').fill(INSTAGRAM_PAGE_URL);
  await page.getByRole('button', { name: 'Inspect' }).click();
}

test.describe('Instagram adapter (deterministic fixtures, never the real site)', () => {
  test('reports a CORS-blocked post and shows the official embed instead of fake controls', async ({
    page,
  }) => {
    await installInstagramFixtures(page, LOCAL_BASE, { blockPage: true });
    await inspectInstagram(page);

    await expect(page.getByText('Page blocked (CORS)').first()).toBeVisible();
    await expect(
      page.getByText(/Access-Control-Allow-Origin|cannot read the HTML/i).first(),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download Video' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Download Thumbnail' })).toHaveCount(0);
    await expect(page.getByTitle(/Instagram embed/)).toBeVisible();
  });

  test('previews a fixture Reel and streams it through the real download pipeline', async ({
    page,
  }) => {
    await installInstagramFixtures(page, LOCAL_BASE);
    await inspectInstagram(page);

    await expect(page.getByText('Media readable')).toBeVisible();
    await expect(page.getByText('Fixture Reel')).toBeVisible();
    await expect(page.getByAltText('Instagram media thumbnail')).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download Video' }).click(),
    ]);

    expect(download.suggestedFilename()).toBe('clip.mp4');
    await expect(
      page.getByText('Handed to the browser download manager'),
    ).toBeVisible();
  });

  test('downloads a readable thumbnail independently from the video', async ({ page }) => {
    await installInstagramFixtures(page, LOCAL_BASE);
    await inspectInstagram(page);

    await expect(page.getByText('Media readable')).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download Thumbnail' }).click(),
    ]);

    expect(download.suggestedFilename()).toBe('poster.png');
  });

  test('lists carousel items and downloads the selected slide', async ({ page }) => {
    await installInstagramFixtures(page, LOCAL_BASE, { carousel: true });
    await inspectInstagram(page);

    await expect(page.getByText('Carousel items')).toBeVisible();
    await expect(page.getByText('2 media items')).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download', exact: true }).first().click(),
    ]);

    expect(download.suggestedFilename()).toBe('slide-1.png');
  });

  test('keeps the poster available when the video CDN refuses CORS', async ({ page }) => {
    await installInstagramFixtures(page, LOCAL_BASE, { blockVideo: true });
    await inspectInstagram(page);

    await expect(page.getByText('Partially readable')).toBeVisible();
    await expect(page.getByText('1 of 2')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download Video' })).toHaveCount(0);
    await expect(page.getByText('Carousel items')).toHaveCount(0);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download Image' }).click(),
    ]);

    expect(download.suggestedFilename()).toBe('poster.png');
  });
});
