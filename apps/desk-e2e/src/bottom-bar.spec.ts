import { type Page, expect, test } from '@playwright/test';

// The phone's bottom bar stays on the bottom edge of the screen, and no page is wider than the
// screen, which would let the bar slide when the page is panned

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

test('the bar sits on the bottom edge, with no sideways overflow, on the pile and the four phone tabs', async ({
  page
}) => {
  for (const hash of ['pile', 'home', 'waiting', 'not-ready', 'tickets']) {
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

  await page.locator('[data-tab="more"]').click();
  await expect(
    page.locator('[data-sidebar="sidebar"][data-mobile="true"]')
  ).toBeVisible();
  // The page's own row closes the sheet
  await page
    .locator('[data-sidebar="sidebar"][data-mobile="true"] [data-view="pile"]')
    .click();
  await expect(
    page.locator('[data-sidebar="sidebar"][data-mobile="true"]')
  ).toHaveCount(0);
  await expectBarOnTheEdge(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectBarOnTheEdge(page);
});

test('the pile lights Not ready on the bar, and a page behind More lights More', async ({
  page
}) => {
  await page.goto('/?pile#/pile');
  await expect(page.locator('[data-tab="not-ready"]')).toHaveAttribute(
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
