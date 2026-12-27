import { type Page, expect, test } from '@playwright/test';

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

// On a phone the page is a list of its own, one tap target a ticket, and a ticket's pane takes the
// whole page. The harness holds seven open tickets: COD-10 with COD-3 and COD-11, and COD-20 with
// COD-21 and, flattened under it, COD-22 and COD-23

const PHONE = { width: 390, height: 844 };

const OPEN = [
  'COD-10',
  'COD-3',
  'COD-11',
  'COD-20',
  'COD-21',
  'COD-22',
  'COD-23'
];

test.describe('on a phone', () => {
  test.use({ viewport: PHONE });

  const rows = (page: Page) =>
    page.locator('main#tickets [data-rows] [data-ticket]');

  const ticketsOf = (page: Page) =>
    rows(page).evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-ticket'))
    );

  test('the list shows a row for each open ticket, sub-issues under their parent', async ({
    page
  }) => {
    await page.goto('/#/tickets');
    await expect(rows(page)).toHaveCount(OPEN.length);
    expect(await ticketsOf(page)).toEqual(OPEN);
    await expect(page.locator('#tree-row-COD-10')).toHaveAttribute(
      'data-depth',
      '0'
    );
    await expect(page.locator('#tree-row-COD-3')).toHaveAttribute(
      'data-depth',
      '1'
    );
    await expect(page.locator('#tree-row-COD-3 [data-line]')).toContainText(
      'PR 7'
    );
    // The tree's own controls are not drawn
    await expect(page.locator('[data-filter="finished"]')).toHaveCount(0);
    await expect(page.locator('[data-badges]')).toHaveCount(0);
  });

  test('a tap on a row opens the ticket full page, and Back returns to the list', async ({
    page
  }) => {
    await page.goto('/#/tickets');
    await page.locator('#tree-row-COD-3').click();
    await expect(page).toHaveURL(/#\/tickets\/COD-3$/);
    const pane = page.getByRole('complementary', { name: 'Ticket COD-3' });
    await expect(pane).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    // The bottom bar stays, and the back button names where it goes
    await expect(
      page.getByRole('navigation', { name: 'Sections' })
    ).toBeVisible();
    const back = pane.getByRole('button', { name: 'Back to the list' });
    await expect(back).toHaveText('Back to the list');

    await back.click();
    await expect(page).toHaveURL(/#\/tickets$/);
    await expect(pane).toHaveCount(0);
    await expect(rows(page)).toHaveCount(OPEN.length);
  });

  test('#/tickets/COD-n opens the ticket directly, and Back lists the tickets', async ({
    page
  }) => {
    await page.goto('/#/tickets/COD-11');
    const pane = page.getByRole('complementary', { name: 'Ticket COD-11' });
    await expect(pane).toBeVisible();
    await expect(rows(page)).toHaveCount(0);

    await pane.getByRole('button', { name: 'Back to the list' }).click();
    await expect(rows(page)).toHaveCount(OPEN.length);
  });

  test('the switch changes the rows: Active keeps the parent of an active part, Done lists the finished', async ({
    page
  }) => {
    await page.goto('/#/tickets');
    await expect(rows(page)).toHaveCount(OPEN.length);

    await page.locator('[data-filter="active"]').click();
    // COD-20 is not active itself and stays as the parent of COD-21 and COD-22; COD-11 and COD-23 go
    await expect
      .poll(() => ticketsOf(page))
      .toEqual(['COD-10', 'COD-3', 'COD-20', 'COD-21', 'COD-22']);

    await page.locator('[data-filter="done"]').click();
    await expect(rows(page)).toHaveCount(0);
    const done = page.locator('main#tickets [data-ticket]');
    await expect(done).toHaveText([/COD-92/, /COD-91/, /COD-90/]);

    await page.locator('[data-filter="open"]').click();
    await expect.poll(() => ticketsOf(page)).toEqual(OPEN);
  });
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
