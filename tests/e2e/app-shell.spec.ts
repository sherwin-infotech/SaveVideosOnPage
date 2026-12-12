import { expect, test } from '@playwright/test';

test.describe('application shell', () => {
  test('renders the downloader workspace and primary navigation', async ({ page }) => {
    await page.goto('/');

    await expect(
      page.getByRole('heading', {
        name: /Save a (video, audio file or image|reel, video or image)/i,
      }),
    ).toBeVisible();
    await expect(page.getByLabel('Media URL')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Inspect' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Paste' })).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Primary' });
    await expect(nav.getByRole('link', { name: 'Download' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    // The workspace starts empty; it must not claim a file is ready.
    await expect(page.getByRole('heading', { name: 'Ready to download' })).toHaveCount(0);
  });

  test('navigates between download, history and settings without a reload', async ({
    page,
  }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Primary' });

    await nav.getByRole('link', { name: 'History' }).click();
    await expect(page).toHaveURL(/#\/history$/);
    await expect(page.getByRole('heading', { name: 'Download history', level: 1 })).toBeVisible();

    await nav.getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await expect(
      page.getByRole('switch', { name: 'Prepare automatically after inspection' }),
    ).toBeVisible();

    await nav.getByRole('link', { name: 'Download' }).click();
    await expect(page).toHaveURL(/#\/download$/);
    await expect(page.getByLabel('Media URL')).toBeVisible();
  });

  test('settings changes persist across a navigation within the session', async ({
    page,
  }) => {
    await page.goto('/#/settings');
    const toggle = page.getByRole('switch', {
      name: 'Prepare automatically after inspection',
    });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');

    await page.getByRole('link', { name: 'Download' }).click();
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(
      page.getByRole('switch', { name: 'Prepare automatically after inspection' }),
    ).toHaveAttribute('aria-checked', 'false');
  });

  test('reports browser capabilities and build limits honestly', async ({ page }) => {
    await page.goto('/#/settings');

    await expect(page.getByRole('heading', { name: 'Browser capabilities' })).toBeVisible();
    for (const label of [
      'Streaming responses',
      'Origin Private File System',
      'IndexedDB',
      'File System Access',
      'Storage quota reporting',
      'Clipboard paste',
    ]) {
      await expect(page.getByText(label, { exact: false }).first()).toBeVisible();
    }

    await expect(page.getByText('Maximum file size', { exact: true })).toBeVisible();
    await expect(page.getByText('HTTP allowlist', { exact: true })).toBeVisible();
  });

  test('stays usable at a narrow mobile viewport without horizontal overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    await expect(page.getByLabel('Media URL')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Inspect' })).toBeVisible();

    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth - root.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('exposes a skip link and semantic landmarks for keyboard users', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toHaveCount(1);
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('contentinfo')).toBeVisible();
  });
});
