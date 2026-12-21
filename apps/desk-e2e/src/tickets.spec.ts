import { expect, test } from '@playwright/test';

// The Tickets page in a real browser on the harness page: the older tree links lead to it, and
// its Done view lists the finished tickets newest first, each opening its pane

for (const [from, to] of [
  ['#tree', '#/tickets'],
  ['#/queue/tree', '#/tickets'],
  ['#/queue/tree/COD-3', '#/tickets/COD-3']
]) {
  test(`${from} opens the Tickets page at ${to}`, async ({ page }) => {
    await page.goto(`/${from}`);
    await expect(page.locator('main#tickets')).toBeVisible();
    await expect(page.locator('#tree-row-COD-3')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${to}$`));
  });
}

test('the Queue page has no Tree tab', async ({ page }) => {
  await page.goto('/#/queue');
  await expect(page.locator('main#queue')).toBeVisible();
  await expect(page.locator('[data-tab="tree"]')).toHaveCount(0);
});

test('the Done view lists finished tickets newest first and opens a pane', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/tickets');
  await page.locator('[data-filter="done"]').click();

  const rows = page.locator('main#tickets [data-ticket]');
  await expect(rows).toHaveText([/COD-92/, /COD-91/, /COD-90/]);
  await expect(rows.first().locator('[data-finished]')).toHaveText(/2026/);

  await rows.first().click();
  await expect(page).toHaveURL(/#\/tickets\/COD-92$/);
  await expect(page.locator('#tree-row-COD-92')).toHaveAttribute(
    'aria-current',
    'true'
  );
});
