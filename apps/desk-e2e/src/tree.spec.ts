import { expect, test } from '@playwright/test';

// The tree rows' layout below lg, measured in a real browser on the harness page: the badges wrap
// on a line of their own under the title, and the title keeps the rest of its line

const SIZES = [
  { width: 375, height: 667 },
  { width: 768, height: 900 }
];

for (const size of SIZES) {
  test(`at ${size.width}px a nested row keeps its title on one line with the badges under it`, async ({
    page
  }) => {
    await page.setViewportSize(size);
    await page.goto('/#/queue/tree');
    const row = page.locator('#tree-row-COD-3');
    await expect(row).toBeVisible();

    const title = await row.locator('[data-title]').boundingBox();
    // The first badge, past the line's indent
    const badges = await row.locator('[data-badges] > *').first().boundingBox();
    const ticket = await row.getByText('COD-3', { exact: true }).boundingBox();
    if (!title || !badges || !ticket) throw new Error('row not laid out');

    // The title takes the rest of the ticket's line, not a few characters of it
    expect(title.y).toBeCloseTo(ticket.y, -1);
    expect(title.width).toBeGreaterThan(size.width / 3);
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
