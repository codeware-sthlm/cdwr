import { type Locator, type Page, expect, test } from '@playwright/test';

// jsdom has no layout, so whether a pane keeps its height and scrolls on its own is only seen
// here, measured in a real browser on the harness page

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** The pane's box and scroll, and the header's height */
const measure = (pane: Locator) =>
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

type Case = { page: string; hash: string; pane: string };

/** Opens a page with its pane at a viewport size, and checks which way back the pane offers */
const open = async (page: Page, c: Case, size: typeof DESKTOP) => {
  await page.setViewportSize(size);
  await page.goto(`/${c.hash}`);
  const pane = page.getByRole('complementary', { name: c.pane });
  await expect(pane).toBeVisible();
  const [shown, hidden] =
    size === DESKTOP
      ? ['Close pane', 'Back to the list']
      : ['Back to the list', 'Close pane'];
  await expect(pane.getByRole('button', { name: shown })).toBeVisible();
  await expect(pane.getByRole('button', { name: hidden })).toBeHidden();
  return pane;
};

const queue = {
  page: 'Queue',
  hash: '#/queue/all/COD-3',
  pane: 'Ticket COD-3'
};
const sites = { page: 'Sites', hash: '#/sites/sites/acme', pane: 'Site ACME' };
const activity = {
  page: 'Activity',
  hash: '#/activity/activity/COD-3',
  pane: 'Ticket COD-3'
};

// Tickets carries the ticket pane on both devices
const tickets = {
  page: 'Tickets',
  hash: '#/tickets/COD-3',
  pane: 'Ticket COD-3'
};

// The ticket pane of COD-3 holds more than the screen; a site's pane is short
const LONG = [queue, activity, tickets];

// Queue and Activity are desktop pages: the phone opens the ticket's pane on Tickets instead
const DESKTOP_ONLY = [queue, activity];

/** The case a phone opens: Tickets for a desktop-only page's ticket pane, else the case itself */
const onPhone = (c: Case) => (DESKTOP_ONLY.includes(c) ? tickets : c);

for (const c of DESKTOP_ONLY) {
  test(`on a phone the ${c.page} pane hash opens the ticket on Tickets`, async ({
    page
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto(`/${c.hash}`);
    await expect(page).toHaveURL(/#\/tickets\/COD-3$/);
    await expect(
      page.getByRole('complementary', { name: c.pane })
    ).toBeVisible();
  });
}

for (const c of [queue, sites, activity, tickets]) {
  test.describe(`${c.page} pane`, () => {
    test('on a desktop it keeps its height and the list scrolls on its own', async ({
      page
    }) => {
      const pane = await open(page, c, DESKTOP);
      const before = await measure(pane);
      expect(before.height).toBeLessThanOrEqual(
        before.viewport - before.headerHeight + 1
      );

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
      expect((await measure(pane)).top).toBeCloseTo(before.top, 0);
    });

    // Queue and Activity redirect on a phone; the Tickets case covers their pane there
    // Sites has no phone counterpart with a pane: a phone's Sites hash lands on Platform
    test('on a phone it has no scroll of its own', async ({ page }) => {
      test.skip(c === sites, 'a phone has no site pane');
      const pane = await open(page, onPhone(c), PHONE);
      const own = await measure(pane);
      expect(own.scrollHeight).toBeLessThanOrEqual(own.clientHeight);
      expect(await pane.evaluate((el) => getComputedStyle(el).overflowY)).toBe(
        'visible'
      );
      // The document reaches the pane's bottom
      const reach = await pane.evaluate((el) => ({
        bottom: el.getBoundingClientRect().bottom + window.scrollY,
        doc: document.scrollingElement?.scrollHeight ?? 0
      }));
      expect(reach.bottom).toBeLessThanOrEqual(reach.doc + 1);
    });
  });
}

// COD-22's parent and sub-issue in the harness have titles of 100+ characters: the pane's width
// decides a relative's line, never the title's
for (const size of [DESKTOP, PHONE]) {
  test(`at ${size.width}px a long-titled relative is no wider than the pane`, async ({
    page
  }) => {
    await page.setViewportSize(size);
    await page.goto('/#/tickets/COD-22');
    const pane = page.getByRole('complementary', { name: 'Ticket COD-22' });
    const lines = pane.locator('ul[aria-label] > li > button');
    await expect(lines).toHaveCount(2);

    // The pane's own edge, and the page's: a line reaches into the pane's padding by design
    const edge = await pane.evaluate((el) =>
      Math.min(
        el.getBoundingClientRect().right,
        document.scrollingElement?.clientWidth ?? 0
      )
    );
    for (const line of await lines.evaluateAll((els) =>
      els.map((el) => ({
        text: el.textContent?.slice(0, 6),
        right: el.getBoundingClientRect().right
      }))
    ))
      expect(
        line.right,
        `${line.text} past the pane's edge at ${edge}px`
      ).toBeLessThanOrEqual(edge + 1);
  });
}

for (const c of LONG) {
  test.describe(`${c.page} pane, taller than the screen`, () => {
    test('on a desktop it scrolls inside itself, its cards kept whole', async ({
      page
    }) => {
      const pane = await open(page, c, DESKTOP);
      const before = await measure(pane);
      expect(before.scrollHeight).toBeGreaterThan(before.clientHeight);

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
      await open(page, onPhone(c), PHONE);
      const doc = await page.evaluate(() => ({
        height: document.scrollingElement?.scrollHeight ?? 0,
        viewport: window.innerHeight
      }));
      expect(doc.height).toBeGreaterThan(doc.viewport);
    });
  });
}
