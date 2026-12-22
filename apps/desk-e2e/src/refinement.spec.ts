import { type Page, expect, test } from '@playwright/test';

// The Refinement page on the harness page: its rows by the list's own width, its pane, and the
// Accept and Dismiss buttons, whose commands go to a stub the harness keeps when asked with `?controls`

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

/** The command bodies the stub received, oldest first */
const sentCommands = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { sentCommands: unknown[] }).sentCommands
  );

// The harness lists five tickets, each with a title of 100+ characters: the list's width decides a
// row's, never the title's, and the page never scrolls sideways
test('at 390px no row is wider than its list', async ({ page }) => {
  await page.setViewportSize(PHONE);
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
    '4 proposals'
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

test('the proposals filter keeps the tickets with an open proposal', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/#/refinement');
  await page.locator('[data-filter="proposals"]').click();
  // COD-3 and COD-4 answered theirs
  await expect(page.locator('main#refinement [data-ticket]')).toHaveText([
    /COD-1/
  ]);
});

for (const size of [PHONE, DESKTOP]) {
  test(`at ${size.width}px a row opens its pane`, async ({ page }) => {
    await page.setViewportSize(size);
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
}

for (const [ticket, state] of [
  ['COD-3', 'accepted'],
  ['COD-4', 'dismissed']
] as const) {
  test(`a ${state} proposal shows its state with no buttons`, async ({
    page
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto(`/?controls#/refinement/${ticket}`);
    const card = page.locator(`[data-proposal][data-state="${state}"]`);
    await expect(card).toBeVisible();
    await expect(card.getByRole('button')).toHaveCount(0);
  });
}

test('Accept sends refine-accept, opens the ticket in Linear and marks the proposal accepted', async ({
  page
}) => {
  await page
    .context()
    .route('https://linear.app/**', (route) => route.fulfill({ body: '' }));
  await page.setViewportSize(DESKTOP);
  await page.goto('/?controls#/refinement/COD-1');
  const card = page.locator('[data-proposal][data-state="open"]').first();
  const id = await card.getAttribute('data-proposal');

  const popup = page.waitForEvent('popup');
  await card.getByRole('button', { name: /^Accept/ }).click();
  expect((await popup).url()).toBe('https://linear.app/codeware/issue/COD-1');

  expect(await sentCommands(page)).toEqual([
    expect.objectContaining({ kind: 'refine-accept', args: { finding: id } })
  ]);
  await expect(
    page.locator(`[data-proposal="${id}"][data-state="accepted"]`)
  ).toBeVisible();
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
