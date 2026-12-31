import { type Page, expect, test } from '@playwright/test';

// The Refinement page on the harness page: its rows by the list's own width, its pane, and the
// Accept and Dismiss buttons, whose commands go to a stub the harness keeps when asked with `?controls`

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const NARROW = { width: 640, height: 900 };

/** The command bodies the stub received, oldest first */
const sentCommands = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { sentCommands: unknown[] }).sentCommands
  );

// Refinement is a desktop page: the phone has no such page and lands on the Overview
test('at 390px the page redirects to the Overview', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/#/refinement');
  await expect(page.locator('main#overview')).toBeVisible();
  await expect(page.locator('main#refinement')).toHaveCount(0);
});

// The harness lists five tickets, each with a title of 100+ characters: the list's width decides a
// row's, never the title's, and the page never scrolls sideways; the narrowest desktop is where it would
test('at 640px no row is wider than its list', async ({ page }) => {
  await page.setViewportSize(NARROW);
  await page.goto('/#/refinement');
  const rows = page.locator('main#refinement [data-ticket]');
  await expect(rows).toHaveCount(5);

  const widths = await rows.evaluateAll((els) =>
    els.map((el) => ({
      ticket: el.getAttribute('data-ticket'),
      row: el.getBoundingClientRect().width,
      right: el.getBoundingClientRect().right,
      list:
        el.closest('[data-slot="table-container"]')?.getBoundingClientRect()
          .width ?? 0,
      page: document.scrollingElement?.clientWidth ?? 0
    }))
  );
  for (const w of widths) {
    expect(w.row, `${w.ticket} in a list ${w.list}px wide`).toBeLessThanOrEqual(
      w.list + 1
    );
    expect(
      w.right,
      `${w.ticket} on a page ${w.page}px wide`
    ).toBeLessThanOrEqual(w.page + 1);
  }
  const doc = await page.evaluate(() => ({
    scrollWidth: document.scrollingElement?.scrollWidth ?? 0,
    clientWidth: document.scrollingElement?.clientWidth ?? 0
  }));
  expect(doc.scrollWidth).toBeLessThanOrEqual(doc.clientWidth);
});

test('the header and the ranked rows read from the newest run', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/#/refinement');
  await expect(page.locator('[data-run="read"]')).toHaveText('4 tickets read');
  await expect(page.locator('[data-run="proposals"]')).toHaveText(
    '4 of 6 proposals open'
  );
  // COD-4's only proposal was dismissed, so its row says so rather than a bare count
  await expect(page.locator('[data-proposals="COD-4"]')).toHaveText(
    'dismissed'
  );
  const rows = page.locator('main#refinement [data-ticket]');
  await expect(rows.locator('.score')).toHaveText([
    '80',
    '65',
    '50',
    '40',
    '20'
  ]);
  await expect(rows.locator('.change')).toHaveText([
    '▲ 10',
    '0',
    'new',
    '▼ 15',
    '0'
  ]);
});

test('the proposals filter keeps the tickets with an open or refused proposal', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/#/refinement');
  await page.locator('[data-filter="proposals"]').click();
  // COD-4 answered its own; COD-2's refused one and COD-3's accept that applied nothing wait for an answer again
  await expect(page.locator('main#refinement [data-ticket]')).toHaveText([
    /COD-1/,
    /COD-2/,
    /COD-3/
  ]);
});

test('at 1440px a row opens its pane', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/#/refinement');
  await page.locator('#refine-row-COD-1').click({ position: { x: 4, y: 4 } });
  const pane = page.getByRole('complementary', {
    name: 'Refinement of COD-1'
  });
  await expect(pane).toBeVisible();
  await expect(pane.locator('[data-part]')).toHaveCount(6);
  await expect(pane.locator('[data-proposal]')).toHaveCount(2);
  expect(page.url()).toContain('#/refinement/COD-1');
});

// A ticket named on a desktop-only page opens that ticket's pane on Tickets on the phone
test('at 390px a refinement hash for a ticket opens the ticket on Tickets', async ({
  page
}) => {
  await page.setViewportSize(PHONE);
  await page.goto('/#/refinement/COD-1');
  await expect(page).toHaveURL(/#\/tickets\/COD-1$/);
  await expect(
    page.getByRole('complementary', { name: 'Ticket COD-1' })
  ).toBeVisible();
  await expect(page.locator('main#refinement')).toHaveCount(0);
});

test('a dismissed proposal shows its state with no buttons', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/?controls#/refinement/COD-4');
  const card = page.locator('[data-proposal][data-state="dismissed"]');
  await expect(card).toBeVisible();
  await expect(card.getByRole('button')).toHaveCount(0);
});

test('an accept that applied nothing shows its state with Accept again', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/?controls#/refinement/COD-3');
  const card = page.locator('[data-proposal][data-state="accepted"]');
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: /^Accept/ })).toBeVisible();
});

test('an applied proposal shows its state with no buttons, a refused one its reason with both', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/?controls#/refinement/COD-2');
  const applied = page.locator('[data-proposal][data-state="applied"]');
  await expect(applied).toBeVisible();
  await expect(applied.getByRole('button')).toHaveCount(0);

  const refused = page.locator('[data-proposal][data-state="refused"]');
  await expect(refused).toBeVisible();
  await expect(refused).toContainText('refused: COD-72 is already canceled');
  await expect(refused.getByRole('button', { name: /^Accept/ })).toBeVisible();
  await expect(refused.getByRole('button', { name: /^Dismiss/ })).toBeVisible();
});

test('Accept on a cancel sends refine-accept, marks the proposal pending and opens no Linear tab', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/?controls#/refinement/COD-1');
  const card = page
    .locator('[data-proposal][data-state="open"]')
    .filter({ hasText: 'cancel' })
    .first();
  const id = await card.getAttribute('data-proposal');
  let opened = false;
  page.on('popup', () => (opened = true));

  await card.getByRole('button', { name: /^Accept/ }).click();

  expect(await sentCommands(page)).toEqual([
    expect.objectContaining({ kind: 'refine-accept', args: { finding: id } })
  ]);
  await expect(
    page.locator(`[data-proposal="${id}"][data-state="pending"]`)
  ).toBeVisible();
  await expect(
    page.locator(`[data-proposal="${id}"]`).getByRole('button')
  ).toHaveCount(0);
  expect(opened).toBe(false);
});

test('Dismiss sends dismiss and marks the proposal dismissed', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/?controls#/refinement/COD-1');
  const card = page.locator('[data-proposal][data-state="open"]').first();
  const id = await card.getAttribute('data-proposal');

  await card.getByRole('button', { name: /^Dismiss/ }).click();

  await expect(
    page.locator(`[data-proposal="${id}"][data-state="dismissed"]`)
  ).toBeVisible();
  expect(await sentCommands(page)).toEqual([
    expect.objectContaining({ kind: 'dismiss', args: { finding: id } })
  ]);
});

test('the ? beside the last run opens the help, which names the score parts', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/#/refinement');
  await page.getByRole('button', { name: 'How refinement works' }).click();
  const help = page.locator('[data-help-content]');
  await expect(help).toBeVisible();
  await expect(help).toContainText(
    'priority up to 30, blocks up to 20, impact up to 20, project up to 15 and size up to 15'
  );
  await expect(help).toContainText('It stays dismissed for 90 days');
});

test('an open proposal says what Accept does, and the scores are tinted by band', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/#/refinement/COD-1');
  const card = page.locator('[data-proposal][data-state="open"]').first();
  await expect(card.locator('[data-accept-line]')).toContainText('Accept: ');

  // 80 is high, 40 is mid and 20 is low
  const band = (ticket: string) =>
    page.locator(`#refine-row-${ticket} [data-band]`);
  await expect(band('COD-1')).toHaveAttribute('data-band', 'high');
  await expect(band('COD-1')).toHaveClass(/text-review-text/);
  await expect(band('COD-4')).toHaveAttribute('data-band', 'mid');
  await expect(band('COD-5')).toHaveAttribute('data-band', 'low');
});
