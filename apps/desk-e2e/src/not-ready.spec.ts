import { type Page, expect, test } from '@playwright/test';

// The Not ready deck on a desktop: Queue › Not ready lists the cards and opens one with its moves.
// The commands go to a stub the harness keeps when asked with `?controls`

const DESKTOP = { width: 1440, height: 900 };

/** The command bodies the stub received, oldest first */
const sentCommands = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { sentCommands: unknown[] }).sentCommands
  );

test('the Not ready page of a ticket opens as the Queue tab with the card open', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/#/not-ready/COD-20');
  await expect(page).toHaveURL(/#\/queue\/not-ready\/COD-20$/);
  await expect(page.getByRole('tab', { name: /Not ready/ })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await expect(page.locator('tr[data-ticket="COD-20"]')).toBeVisible();
  await expect(
    page.getByRole('complementary', { name: 'Not ready COD-20' })
  ).toBeVisible();
});

test('Ready on a card of the tab sends the ready command', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/?controls#/queue/not-ready');
  await page.locator('#queue-row-COD-20').click({ position: { x: 4, y: 4 } });
  const pane = page.getByRole('complementary', { name: 'Not ready COD-20' });
  await expect(pane).toBeVisible();
  await pane.getByRole('button', { name: 'Ready' }).click();
  await expect
    .poll(async () => await sentCommands(page))
    .toEqual([
      expect.objectContaining({ kind: 'ready', args: { ticket: 'COD-20' } })
    ]);
  // The card has left the table
  await expect(page.locator('tr[data-ticket="COD-20"]')).toHaveCount(0);
});
