import { expect, test } from '@playwright/test';

import { openSidebar } from './sidebar';

// The desk shows the pages of the device its window is: the Overview on both, compact on a phone
// (600px and below) and in full on a desktop. Resizing across the breakpoint re-renders it live,
// with no reload

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

test('resizing across the phone width switches the compact and the full Overview without a reload', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  await expect(page.locator('main#overview')).toBeVisible();
  await expect(page.getByTestId('phone-overview')).toHaveCount(0);
  // Survives only while the document does: a reload would clear it
  await page.evaluate(() => {
    (window as unknown as { __deskLoaded: boolean }).__deskLoaded = true;
  });

  await page.setViewportSize(PHONE);
  await expect(page.locator('main#overview')).toBeVisible();
  await expect(page.getByTestId('phone-overview')).toBeVisible();
  await openSidebar(page);
  // Overview and Decide are tabs of the bottom bar, so the sidebar behind More lists the other phone pages
  await expect(page.locator('[data-view="pile"]').first()).toBeVisible();
  await expect(page.locator('[data-view="decide"]')).toHaveCount(0);
  await expect(page.locator('[data-view="overview"]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.setViewportSize(DESKTOP);
  await expect(page.locator('main#overview')).toBeVisible();
  await expect(page.getByTestId('phone-overview')).toHaveCount(0);
  await expect(page.locator('[data-view="overview"]').first()).toBeVisible();
  await expect(page.locator('[data-view="decide"]')).toHaveCount(0);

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
  await expect(page.locator('main#overview')).toBeVisible();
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

test('a phone and a desktop both open on the Overview, the phone on its compact one', async ({
  page
}) => {
  await page.setViewportSize(PHONE);
  await page.goto('/');
  await expect(page.locator('main#overview')).toBeVisible();
  await expect(page.getByTestId('phone-overview')).toBeVisible();

  await page.setViewportSize(DESKTOP);
  await page.goto('about:blank');
  await page.goto('/');
  await expect(page.locator('main#overview')).toBeVisible();
  await expect(page.getByTestId('phone-overview')).toHaveCount(0);
});

test('on a phone the Home, Waiting and Not ready hashes land on the Overview and Decide', async ({
  page
}) => {
  await page.setViewportSize(PHONE);
  for (const hash of ['home', 'waiting', 'waiting/COD-20']) {
    await page.goto('about:blank');
    await page.goto(`/#/${hash}`);
    await expect(page.locator('main#overview')).toBeVisible();
  }
  await page.goto('about:blank');
  await page.goto('/#/not-ready');
  await expect(page).toHaveURL(/#\/decide(\/|$)/);
  await expect(page.locator('main#decide')).toBeVisible();
});
