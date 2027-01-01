import { type Page, expect, test } from '@playwright/test';

// The phone's bottom bar stays on the bottom edge of the screen, and no page is wider than the
// screen, which would let the bar slide when the page is panned

import { moreDrawer, openSidebar } from './sidebar';

const PHONE = { width: 390, height: 844 };

/** The bar's bottom edge and the page's overflow, as a phone shows them */
const measure = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector('nav[aria-label="Sections"]');
    return {
      bottom: bar?.getBoundingClientRect().bottom ?? null,
      height: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      width: window.innerWidth
    };
  });

const expectBarOnTheEdge = async (page: Page) => {
  const m = await measure(page);
  expect(m.bottom).toBe(m.height);
  expect(m.scrollWidth).toBeLessThanOrEqual(m.width);
};

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(PHONE);
});

test('the bar sits on the bottom edge, with no sideways overflow, on the pile and the three phone tabs', async ({
  page
}) => {
  for (const hash of ['pile', 'overview', 'decide', 'tickets']) {
    await page.goto(`/?pile&controls#/${hash}`);
    await expect(page.locator('nav[aria-label="Sections"]')).toBeVisible();
    await expectBarOnTheEdge(page);
    await page.mouse.wheel(0, 2000);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expectBarOnTheEdge(page);
  }
});

test('the bar stays put on the pile after Apply, and after More opens and closes', async ({
  page
}) => {
  await page.goto('/?pile&controls#/pile');
  await expect(page.locator('main#pile')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expectBarOnTheEdge(page);

  await page.getByRole('button', { name: /^Apply/ }).click();
  await expectBarOnTheEdge(page);

  await openSidebar(page);
  // The page's own row closes the drawer
  await moreDrawer(page).locator('[data-view="pile"]').click();
  await expect(moreDrawer(page)).toHaveCount(0);
  await expectBarOnTheEdge(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectBarOnTheEdge(page);
});

test('More opens a drawer that a drag down closes', async ({ page }) => {
  await page.goto('/#/overview');
  await openSidebar(page);
  const drawer = moreDrawer(page);
  // Measured mid slide-in, the box sits too low to grab the drawer's head
  await drawer.evaluate((el) =>
    Promise.all(el.getAnimations().map((a) => a.finished))
  );
  // vaul ignores a drag that starts right after the drawer opened, so the drag is tried again until it closes
  await expect(async () => {
    const box = await drawer.boundingBox();
    if (!box) throw new Error('The More drawer has no box');
    const x = box.x + box.width / 2;
    // Grab the drawer by its head, above the rows, and pull it down past its own height
    await page.mouse.move(x, box.y + 12);
    await page.mouse.down();
    await page.mouse.move(x, box.y + box.height / 2, { steps: 8 });
    await page.mouse.move(x, box.y + box.height + 40, { steps: 8 });
    await page.mouse.up();
    await expect(drawer).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  await expect(page.locator('[data-tab="more"]')).toBeFocused();
});

test('More closes with Escape and gives focus back to More', async ({
  page
}) => {
  await page.goto('/#/overview');
  await openSidebar(page);
  await page.keyboard.press('Escape');
  await expect(moreDrawer(page)).toHaveCount(0);
  await expect(page.locator('[data-tab="more"]')).toBeFocused();
});

test('a page chosen in the More drawer leaves focus on More', async ({
  page
}) => {
  await page.goto('/#/overview');
  await openSidebar(page);
  await moreDrawer(page).locator('[data-view="platform"]').click();
  await expect(moreDrawer(page)).toHaveCount(0);
  await expect(page.locator('[data-tab="more"]')).toBeFocused();
});

test('the pile lights Decide on the bar, and a page behind More lights More', async ({
  page
}) => {
  await page.goto('/?pile#/pile');
  await expect(page.locator('[data-tab="decide"]')).toHaveAttribute(
    'aria-current',
    'page'
  );
  await page.goto('/#/platform');
  await expect(page.locator('[data-tab="more"]')).toHaveAttribute(
    'data-active',
    ''
  );
  await expect(
    page.locator('nav[aria-label="Sections"] [aria-current="page"]')
  ).toHaveCount(0);
});
