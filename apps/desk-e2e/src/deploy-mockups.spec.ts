import { expect, test } from '@playwright/test';

// Not a test of behaviour: draws the boards of COD-1268's deploy mockups from the harness page
// `deploy-mockups.html`, one full-page shot each, for the ticket's approval

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

const OUT = '/work/codeware-cod-1268/.showcase-images/cod-1268';

const SCREENS = [
  { id: 'desk-run', size: DESKTOP, heading: 'Deploy run #51864122801' },
  { id: 'desk-run-empty', size: DESKTOP, heading: 'Deploy run #51840977120' },
  { id: 'desk-run-phone', size: PHONE, heading: 'Deploy run #51864122801' },
  { id: 'phone-behind', size: PHONE, heading: 'Also waiting on you' },
  { id: 'phone-blocks', size: PHONE, heading: 'Blocks production' },
  { id: 'phone-home', size: PHONE, heading: 'Platform' }
] as const;

SCREENS.forEach(({ id, size, heading }, i) => {
  test(`board ${id}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(`/deploy-mockups.html?screen=${id}`);
    await expect(
      page.getByRole('heading', { name: heading, exact: true })
    ).toBeVisible();
    await page.screenshot({
      path: `${OUT}/${String(i + 1).padStart(2, '0')}-${id}.png`,
      fullPage: true
    });
  });
});
