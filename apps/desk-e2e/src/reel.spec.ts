import { type Page, expect, test } from '@playwright/test';

// The Suggestions tab's two layouts, measured in a real browser on the harness page: the reel and
// the stage side by side from 1280, one card a screen below it

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** A 1×1 PNG for every card image, which the harness does not serve */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

const open = async (page: Page, size: typeof DESKTOP, hash = '') => {
  await page.route('**/shots/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: PNG })
  );
  await page.setViewportSize(size);
  await page.goto(`/#/queue/ideas${hash}`);
  const stage = page.locator('[data-stage]');
  await expect(stage).toBeVisible();
  return stage;
};

test.describe('Suggestions reel', () => {
  test('on a desktop the reel sits beside the stage, before and after side by side', async ({
    page
  }) => {
    const stage = await open(page, DESKTOP);
    const reel = page.getByRole('navigation', { name: 'Suggestions' });
    await expect(reel).toBeVisible();
    await expect(reel.getByRole('region', { name: 'Today' })).toBeVisible();
    await expect(reel.getByRole('region', { name: 'Earlier' })).toBeVisible();

    const list = await reel.boundingBox();
    const box = await stage.boundingBox();
    expect((list?.x ?? 0) + (list?.width ?? 0)).toBeLessThanOrEqual(
      box?.x ?? 0
    );

    // The first card to decide is on the stage under its ticket's title, with both sides in one row
    await expect(stage.getByRole('heading')).toHaveText('Title of COD-50');
    const before = await stage.locator('[data-side="before"]').boundingBox();
    const after = await stage.locator('[data-side="after"]').boundingBox();
    expect(before?.y).toBeCloseTo(after?.y ?? NaN, 0);
    expect((before?.x ?? 0) + (before?.width ?? 0)).toBeLessThanOrEqual(
      after?.x ?? 0
    );
    await expect(
      stage.getByRole('button', { name: 'wrong direction' })
    ).toBeVisible();
    await expect(stage.getByRole('radio', { name: 'Before' })).toBeHidden();
  });

  test('j moves to the next card and puts it in the hash', async ({ page }) => {
    const stage = await open(page, DESKTOP);
    await page.locator('body').press('j');
    await expect(page).toHaveURL(/#\/queue\/ideas\/COD-53$/);
    await expect(stage.locator('pre')).toContainText('shotUrl(base, path)');
  });

  test('on a phone it shows one card, one side and two big buttons', async ({
    page
  }) => {
    const stage = await open(page, PHONE);
    await expect(
      page.getByRole('navigation', { name: 'Suggestions' })
    ).toBeHidden();
    await expect(stage.locator('[data-side="after"]')).toBeVisible();
    await expect(stage.locator('[data-side="before"]')).toBeHidden();
    await stage.getByRole('radio', { name: 'Before' }).click();
    await expect(stage.locator('[data-side="before"]')).toBeVisible();
    await expect(stage.locator('[data-side="after"]')).toBeHidden();
    await expect(
      stage.getByRole('button', { name: 'wrong direction' })
    ).toBeHidden();
    await expect(
      stage.getByRole('button', { name: 'Yes, build it' })
    ).toBeVisible();

    const doc = await page.evaluate(() => ({
      scrollWidth: document.scrollingElement?.scrollWidth ?? 0,
      clientWidth: document.scrollingElement?.clientWidth ?? 0
    }));
    expect(doc.scrollWidth).toBeLessThanOrEqual(doc.clientWidth);
  });

  test('a decided card shows its word instead of the buttons', async ({
    page
  }) => {
    const stage = await open(page, DESKTOP, '/COD-51');
    await expect(stage.getByText('no · not worth it').first()).toBeVisible();
    await expect(
      stage.getByRole('button', { name: 'Yes, build it' })
    ).toHaveCount(0);
  });
});
