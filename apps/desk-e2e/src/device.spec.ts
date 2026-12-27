import { type Page, expect, test } from '@playwright/test';

// The desk shows the pages of the device its window is: Home on a phone (600px and below), the
// Overview on a desktop. Resizing across the breakpoint re-routes live, with no reload

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** Opens the folded sidebar on a phone, so its page buttons are in the page */
const openSidebar = async (page: Page) => {
  await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
};

test('resizing across the phone width switches Overview and Home without a reload', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  await expect(page.locator('main#overview')).toBeVisible();
  await expect(page.locator('main#home')).toHaveCount(0);
  // Survives only while the document does: a reload would clear it
  await page.evaluate(() => {
    (window as unknown as { __deskLoaded: boolean }).__deskLoaded = true;
  });

  await page.setViewportSize(PHONE);
  await expect(page.locator('main#home')).toBeVisible();
  await expect(page.locator('main#overview')).toHaveCount(0);
  await openSidebar(page);
  // Home is a tab of the bottom bar, so the sidebar behind More lists the other phone pages
  await expect(page.locator('[data-view="pile"]').first()).toBeVisible();
  await expect(page.locator('[data-view="home"]')).toHaveCount(0);
  await expect(page.locator('[data-view="overview"]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.setViewportSize(DESKTOP);
  await expect(page.locator('main#overview')).toBeVisible();
  await expect(page.locator('main#home')).toHaveCount(0);
  await expect(page.locator('[data-view="overview"]').first()).toBeVisible();
  await expect(page.locator('[data-view="home"]')).toHaveCount(0);

  expect(
    await page.evaluate(
      () => (window as unknown as { __deskLoaded?: boolean }).__deskLoaded
    )
  ).toBe(true);
});

test('a desktop page open when the window shrinks to a phone goes to its counterpart', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/#/refinement');
  await expect(page.locator('main#refinement')).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __deskLoaded: boolean }).__deskLoaded = true;
  });

  await page.setViewportSize(PHONE);
  await expect(page.locator('main#home')).toBeVisible();
  await expect(page.locator('main#refinement')).toHaveCount(0);
  expect(
    await page.evaluate(
      () => (window as unknown as { __deskLoaded?: boolean }).__deskLoaded
    )
  ).toBe(true);
});

test('a phone opening Sites lands on Platform and a desktop opening Platform on Sites', async ({
  page
}) => {
  await page.setViewportSize(PHONE);
  await page.goto('/#/sites');
  await expect(page).toHaveURL(/#\/platform$/);
  await expect(page.locator('main#platform')).toBeVisible();

  await page.setViewportSize(DESKTOP);
  await page.goto('about:blank');
  await page.goto('/#/platform');
  await expect(page).toHaveURL(/#\/sites/);
  await expect(page.locator('main#sites')).toBeVisible();
});

test('a phone taps a platform line, opens its sheet and reaches the gate confirm step', async ({
  page
}) => {
  await page.setViewportSize(PHONE);
  await page.goto('/?controls#/platform');
  await page.locator('[data-platform-line="acme:cdwr-cms-acme"]').click();
  const gate = page.locator('[data-platform="gate close"]');
  await expect(gate).toBeVisible();
  await gate.click();
  await expect(
    page.getByText('The scheduler runs it on its next tick.')
  ).toBeVisible();
  await expect(page.getByLabel('Type acme to confirm')).toBeVisible();
});

test('a phone opens on Home and a desktop on the Overview', async ({
  page
}) => {
  await page.setViewportSize(PHONE);
  await page.goto('/');
  await expect(page.locator('main#home')).toBeVisible();

  await page.setViewportSize(DESKTOP);
  await page.goto('about:blank');
  await page.goto('/');
  await expect(page.locator('main#overview')).toBeVisible();
});
