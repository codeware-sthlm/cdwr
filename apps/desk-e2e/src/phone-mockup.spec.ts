import { join } from 'node:path';

import { workspaceRoot } from '@nx/devkit';
import { expect, test } from '@playwright/test';

// A throwaway: screenshots of the phone desk's boards (harness/phone.tsx), for approval of the
// mockups on COD-1255

const PHONE = { width: 390, height: 844 };
const OUT = join(workspaceRoot, '.showcase-images/cod-1255');

const BOARDS = [
  ['1-home', 'home'],
  ['2-waiting-on-me', 'waiting'],
  ['3-not-ready-card', 'deck'],
  ['4-dismiss-pile', 'pile'],
  ['5-platform-status', 'platform'],
  ['6-tenant-sheet', 'tenant'],
  ['6b-tenant-confirm', 'confirm'],
  ['6c-gate-confirm', 'gate'],
  ['7-ask', 'ask'],
  ['7b-ask-confirm', 'ask-confirm']
] as const;

for (const [name, screen] of BOARDS) {
  test(name, async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto(`/phone.html?screen=${screen}`);
    await expect(page.locator('main')).toBeVisible();
    await page.waitForTimeout(500);
    // Nothing is wider than the phone
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth
    );
    expect(wide).toBeLessThanOrEqual(PHONE.width);
    await page.screenshot({ path: join(OUT, `${name}.png`) });
    // The full page, with the tab bar at its foot rather than halfway down
    await page.addStyleTag({
      content:
        'nav[aria-label="Sections"], [data-composer] { position: static !important }'
    });
    await page.screenshot({
      path: join(OUT, `${name}-full.png`),
      fullPage: true
    });
  });
}
