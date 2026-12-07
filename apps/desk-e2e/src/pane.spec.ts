import { type Locator, type Page, expect, test } from '@playwright/test';

// jsdom has no layout, so whether a pane keeps its height and scrolls on its own is only seen
// here, measured in a real browser on the harness page

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** The pane's box and scroll, and the header's height */
const measure = (page: Page, pane: Locator) =>
  pane.evaluate((el) => {
    const header = document.querySelector('header');
    return {
      top: el.getBoundingClientRect().top,
      height: el.getBoundingClientRect().height,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      headerHeight: header?.getBoundingClientRect().height ?? 0,
      viewport: window.innerHeight
    };
  });

/** The top of the list column beside the pane */
const listTop = (pane: Locator) =>
  pane.evaluate(
    (el) => el.previousElementSibling?.getBoundingClientRect().top ?? NaN
  );

const cases = [
  { page: 'Queue', hash: '#/queue/all/COD-3', pane: 'Ticket COD-3' },
  { page: 'Sites', hash: '#/sites/sites/acme', pane: 'Site ACME' },
  {
    page: 'Activity',
    hash: '#/activity/activity/COD-3',
    pane: 'Ticket COD-3'
  }
];

for (const c of cases) {
  test.describe(`${c.page} pane`, () => {
    test('on a desktop it keeps its height and scrolls on its own', async ({
      page
    }) => {
      await page.setViewportSize(DESKTOP);
      await page.goto(`/${c.hash}`);
      const pane = page.getByRole('complementary', { name: c.pane });
      await expect(pane).toBeVisible();
      await expect(
        pane.getByRole('button', { name: 'Close pane' })
      ).toBeVisible();
      await expect(
        pane.getByRole('button', { name: 'Back to the list' })
      ).toBeHidden();

      const before = await measure(page, pane);
      expect(before.height).toBeLessThanOrEqual(
        before.viewport - before.headerHeight + 1
      );
      expect(before.scrollHeight).toBeGreaterThan(before.clientHeight);

      // Scrolling over the list leaves the pane where it is
      const list = await pane.evaluate(
        (el) => el.previousElementSibling?.getBoundingClientRect() ?? null
      );
      expect(list).not.toBeNull();
      await page.mouse.move(
        (list?.left ?? 0) + 20,
        (list?.top ?? 0) + (list?.height ?? 0) / 2
      );
      await page.mouse.wheel(0, 600);
      await expect
        .poll(() =>
          pane.evaluate((el) => el.previousElementSibling?.scrollTop ?? 0)
        )
        .toBeGreaterThan(0);
      expect((await measure(page, pane)).top).toBeCloseTo(before.top, 0);

      // Scrolling the pane moves its content, not the list beside it
      const listBefore = await listTop(pane);
      const box = await pane.boundingBox();
      await page.mouse.move(
        (box?.x ?? 0) + 20,
        (box?.y ?? 0) + (box?.height ?? 0) / 2
      );
      await page.mouse.wheel(0, 400);
      await expect
        .poll(() => pane.evaluate((el) => el.scrollTop))
        .toBeGreaterThan(0);
      expect(await listTop(pane)).toBeCloseTo(listBefore, 0);
    });

    test('on a phone the page scrolls as one', async ({ page }) => {
      await page.setViewportSize(PHONE);
      await page.goto(`/${c.hash}`);
      const pane = page.getByRole('complementary', { name: c.pane });
      await expect(pane).toBeVisible();
      await expect(
        pane.getByRole('button', { name: 'Back to the list' })
      ).toBeVisible();
      await expect(
        pane.getByRole('button', { name: 'Close pane' })
      ).toBeHidden();

      const scrolls = await page.evaluate(() => {
        const doc = document.scrollingElement;
        return doc ? doc.scrollHeight > window.innerHeight : false;
      });
      expect(scrolls).toBe(true);
      const own = await measure(page, pane);
      expect(own.scrollHeight).toBeLessThanOrEqual(own.clientHeight);
    });
  });
}
