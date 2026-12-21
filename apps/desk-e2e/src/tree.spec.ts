import { expect, test } from '@playwright/test';

// The tree rows' layout by the list's own width, measured in a real browser on the harness page:
// in a narrow list the badges wrap on a line of their own under the title, and the title keeps the
// rest of its line; in a wide one the badges form a column that lines up across rows

const DESKTOP = { width: 1440, height: 900 };

// A phone, a tablet, and a desktop whose list is narrowed by the open pane
const SIZES = [
  { name: '375px', size: { width: 375, height: 667 }, hash: '#/queue/tree' },
  { name: '768px', size: { width: 768, height: 900 }, hash: '#/queue/tree' },
  {
    name: '1440px with the pane open',
    size: DESKTOP,
    hash: '#/queue/tree/COD-3'
  }
];

for (const { name, size, hash } of SIZES) {
  test(`at ${name} a nested row keeps its title on one line with the badges under it`, async ({
    page
  }) => {
    await page.setViewportSize(size);
    await page.goto(`/${hash}`);
    const row = page.locator('#tree-row-COD-3');
    await expect(row).toBeVisible();

    const box = await row.boundingBox();
    const title = await row.locator('[data-title]').boundingBox();
    // The first badge, past the line's indent
    const badges = await row.locator('[data-badges] > *').first().boundingBox();
    const ticket = await row.getByText('COD-3', { exact: true }).boundingBox();
    if (!box || !title || !badges || !ticket)
      throw new Error('row not laid out');

    // The title takes the rest of the ticket's line, not a few characters of it
    expect(title.y).toBeCloseTo(ticket.y, -1);
    expect(title.width).toBeGreaterThan(box.width / 3);
    // The badges start under the title, on a line below it
    expect(badges.y).toBeGreaterThanOrEqual(title.y + title.height);
    expect(badges.x).toBeCloseTo(title.x, 0);

    const doc = await page.evaluate(() => ({
      scrollWidth: document.scrollingElement?.scrollWidth ?? 0,
      clientWidth: document.scrollingElement?.clientWidth ?? 0
    }));
    expect(doc.scrollWidth).toBeLessThanOrEqual(doc.clientWidth);
  });
}

test('at 1440px with no pane the badge column lines up across rows', async ({
  page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/#/queue/tree');
  await expect(page.locator('#tree-row-COD-3')).toBeVisible();

  const rows = await page.locator('[data-ticket]').evaluateAll((els) =>
    els.map((el) => {
      const title = el.querySelector('[data-title]')?.getBoundingClientRect();
      const badges = el.querySelector('[data-badges]')?.getBoundingClientRect();
      return {
        titleY: title?.y ?? NaN,
        badgesX: badges?.x ?? NaN,
        badgesY: badges?.y ?? NaN,
        badgesRight: badges?.right ?? NaN
      };
    })
  );
  expect(rows.length).toBeGreaterThan(1);
  for (const r of rows) {
    // Beside the title, not under it
    expect(r.badgesY).toBeLessThan(r.titleY + 8);
    // One column, whatever a row's nesting
    expect(r.badgesRight).toBeCloseTo(rows[0].badgesRight, 0);
    expect(r.badgesX).toBeCloseTo(rows[0].badgesX, 0);
  }
});
