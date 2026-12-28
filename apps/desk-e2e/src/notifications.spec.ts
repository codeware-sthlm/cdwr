import { type Page, expect, test } from '@playwright/test';

import { openSidebar } from './sidebar';

// Settings › Notifications in a real browser on the harness page, whose settings carry a control
// token with `?notify`, and whose desk-push calls are stubbed here: the matrix fits at 390px and
// a flip is sent to the function

const SIZES = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 }
} as const;

const SETTINGS = {
  device: 'phone',
  devices: { mac: ['mac-studio'], phone: ['phone'] },
  matrix: {
    deploy: { mac: false, phone: true, slack: true },
    sentry: { mac: false, phone: true, slack: true },
    run_failed: { mac: false, phone: false, slack: true },
    approval: { mac: false, phone: true, slack: false },
    parked: { mac: false, phone: true, slack: false },
    waiting: { mac: false, phone: false, slack: false }
  }
};

/** Stubs desk-push: the settings read, and every switch a POST sends, which `sent` collects */
const stubPush = async (page: Page) => {
  const sent: unknown[] = [];
  await page.route('**/functions/v1/desk-push/**', async (route) => {
    const request = route.request();
    if (request.method() === 'POST') sent.push(request.postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(request.method() === 'GET' ? SETTINGS : { ok: true })
    });
  });
  return sent;
};

/** Opens Settings, then its Notifications tab; a phone opens the sidebar first */
const openNotifications = async (page: Page) => {
  await page.goto('/?notify');
  const settings = page.getByRole('button', { name: 'Settings' }).first();
  if (!(await settings.isVisible())) await openSidebar(page);
  await settings.click();
  await page.getByRole('tab', { name: 'Notifications' }).click();
  await expect(page.getByTestId('notifications')).toBeVisible();
};

for (const [size, viewport] of Object.entries(SIZES)) {
  test.describe(`notification settings at ${size}, ${viewport.width} wide`, () => {
    test.use({ viewport });

    test('shows the six kinds in three columns without a sideways scroll', async ({
      page
    }) => {
      await stubPush(page);
      await openNotifications(page);
      await expect(page.getByRole('row')).toHaveCount(7);
      await expect(page.getByRole('columnheader')).toHaveText([
        'Notice',
        'Mac',
        'Phone',
        'Slack'
      ]);
      await expect(page.locator('[data-urgent]')).toHaveCount(3);
      // The switches load checked as the function says
      await expect(
        page.getByRole('switch', { name: 'Failed production deploy, Slack' })
      ).toBeChecked();
      const overflow = await page.evaluate(() => {
        const table = document.querySelector('[data-slot="table-container"]');
        return {
          page:
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
          table: table ? table.scrollWidth - table.clientWidth : -1
        };
      });
      expect(overflow.page).toBeLessThanOrEqual(0);
      expect(overflow.table).toBeLessThanOrEqual(0);
    });

    test('sends a flipped switch to the function', async ({ page }) => {
      const sent = await stubPush(page);
      await openNotifications(page);
      const slack = page.getByRole('switch', {
        name: 'PR needs your approval, Slack'
      });
      await expect(slack).not.toBeChecked();
      await slack.click();
      await expect(slack).toBeChecked();
      await expect
        .poll(() => sent)
        .toEqual([{ event: 'approval', channel: 'slack', enabled: true }]);
    });
  });
}
