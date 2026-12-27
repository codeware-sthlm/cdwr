import AxeBuilder from '@axe-core/playwright';
import { type Locator, type Page, expect, test } from '@playwright/test';

import {
  ACTIVITY_TABS,
  AGENT_TABS,
  QUEUE_TABS,
  SITES_TABS,
  hashOfActivity,
  hashOfAgent,
  hashOfGuard,
  hashOfQueue,
  hashOfSentry,
  hashOfSites,
  hashOfView,
  pagesOn
} from '../../desk/src/desk/state';

// An accessibility gate over every desk page and tab (COD-1009, COD-1021). Each view, its first
// pane and the settings sheet fail on a critical or serious axe finding, a sideways page scroll,
// a Tab stop with no visible focus ring, an icon-only button with no name, or an Escape that
// leaves the pane or sheet open. Minor and moderate axe findings are printed, not failed

/** The most Tab stops one walk takes; the filled harness has about 100 rows */
const TAB_CAP = 300;

const SIZES = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 }
} as const;

/** What a view does after it loads and before its checks, for a state the hash doesn't hold */
type Step = (page: Page) => Promise<void>;

type View = { name: string; hash: string; before?: Step };

/** The Needs you page's Focus deck: the mode is UI state, so the toggle is pressed, and the checks wait for the deck */
const openFocus: Step = async (page) => {
  await page.getByRole('radio', { name: 'Focus' }).click();
  await page.locator('[data-needs-focus]').waitFor();
};

/** Every page and tab the desk's hash names, read from `state.ts` so a new tab is not missed */
const viewsOfPage = (page: ReturnType<typeof pagesOn>[number]): View[] => {
  switch (page) {
    case 'needs':
      return [
        { name: 'needs', hash: hashOfQueue({ tab: 'needs', ticket: null }) },
        {
          name: 'needs-focus',
          hash: hashOfQueue({ tab: 'needs', ticket: null }),
          before: openFocus
        }
      ];
    case 'queue':
      return QUEUE_TABS.filter((tab) => tab !== 'needs').map((tab) => ({
        name: `queue-${tab}`,
        hash: hashOfQueue({ tab, ticket: null })
      }));
    case 'sites':
      return SITES_TABS.map((tab) => ({
        name: `sites-${tab}`,
        hash: hashOfSites({ tab, key: null })
      }));
    case 'agent':
      return AGENT_TABS.map((tab) => ({
        name: `agent-${tab}`,
        hash: hashOfAgent({ tab, id: null })
      }));
    case 'activity':
      return ACTIVITY_TABS.map((tab) => ({
        name: `activity-${tab}`,
        hash: hashOfActivity({ tab, ticket: null })
      }));
    case 'sentry':
      return [{ name: 'sentry', hash: hashOfSentry(null) }];
    case 'guard':
      return [{ name: 'guard', hash: hashOfGuard(null) }];
    case 'platform':
      return [{ name: 'platform', hash: hashOfView('platform') }];
    case 'progress':
      return [
        { name: 'progress', hash: hashOfView('progress') },
        // A link from Home lights one card
        {
          name: 'progress-item',
          hash: `${hashOfView('progress')}?item=COD-300`
        }
      ];
    default:
      return [{ name: page, hash: hashOfView(page) }];
  }
};

const viewsOf = (pages: ReturnType<typeof pagesOn>): View[] =>
  pages.flatMap(viewsOfPage);

/** A device shows only its own pages, so each size audits the pages its device shows (the phone is 600px and below) */
const VIEWS_OF_SIZE = {
  desktop: viewsOf(pagesOn('desktop')),
  phone: viewsOf(pagesOn('phone'))
};

/** Axe over wcag2a and wcag2aa: critical and serious findings come back as problems, the rest are printed */
const axeProblems = async (page: Page, where: string) => {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  const describe = (v: (typeof violations)[number]) =>
    `${where}: axe ${v.id} (${v.impact}) ${v.help} at ${v.nodes
      .slice(0, 3)
      .map((n) => n.target.join(' '))
      .join(', ')}`;
  const failing = violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious'
  );
  for (const v of violations.filter((v) => !failing.includes(v)))
    console.info(describe(v));
  return failing.map(describe);
};

/** The checks axe misses, read from the page as it stands: a sideways scroll and unnamed icon-only buttons */
const pageProblems = async (page: Page, where: string) => {
  const found = await page.evaluate(() => {
    const doc = document.scrollingElement ?? document.documentElement;
    // Text a screen reader hears: none from an aria-hidden part
    const spoken = (el: Element) => {
      const copy = el.cloneNode(true) as Element;
      copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
      return copy.textContent?.trim() ?? '';
    };
    const unnamed = [...document.querySelectorAll('button, [role="button"]')]
      .filter((el) => {
        const labelledBy = (el.getAttribute('aria-labelledby') ?? '')
          .split(/\s+/)
          .map((id) => document.getElementById(id))
          .some((ref) => ref && spoken(ref));
        const named =
          spoken(el) ||
          el.getAttribute('aria-label')?.trim() ||
          labelledBy ||
          el.getAttribute('title')?.trim();
        // A fixed element has no offsetParent, so visibility is read from its boxes
        return !named && el.getClientRects().length > 0;
      })
      .map((el) => el.outerHTML.slice(0, 200));
    return {
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      unnamed
    };
  });
  return [
    ...(found.scrollWidth > found.clientWidth
      ? [
          `${where}: the page scrolls sideways (${found.scrollWidth} > ${found.clientWidth})`
        ]
      : []),
    ...found.unnamed.map((el) => `${where}: icon-only button has no name ${el}`)
  ];
};

/** Every Tab stop of the view: each one that shows neither a visible outline nor a shadow it lacks unfocused is a problem */
const ringProblems = async (page: Page, where: string) => {
  // Every element's shadow before anything has focus, so a shadow it always has is no ring
  await page.evaluate(() => {
    (document.activeElement as HTMLElement)?.blur();
    const w = window as unknown as {
      __auditShadows?: WeakMap<Element, string>;
      __auditSeen?: WeakSet<Element>;
    };
    w.__auditSeen = new WeakSet();
    w.__auditShadows = new WeakMap();
    for (const el of document.querySelectorAll('*'))
      w.__auditShadows.set(el, getComputedStyle(el).boxShadow);
  });
  const bare = new Set<string>();
  // Every stop until the sequence comes back to one it has seen; the cap only guards a runaway
  for (let i = 0; i < TAB_CAP; i++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      // Past the last stop focus leaves the page; the next Tab comes back to the first
      if (!el || el === document.body) return { again: false, el: null };
      const w = window as unknown as {
        __auditShadows?: WeakMap<Element, string>;
        __auditSeen?: WeakSet<Element>;
      };
      w.__auditSeen ??= new WeakSet();
      if (w.__auditSeen.has(el)) return { again: true, el: null };
      w.__auditSeen.add(el);
      // A ring that transitions in (`transition-all`) starts near alpha 0: read its end state
      for (const a of el.getAnimations())
        if (a instanceof CSSTransition) a.finish();
      const style = getComputedStyle(el);
      const before = w.__auditShadows?.get(el) ?? 'none';
      // A transparent colour has alpha 0: rgba(r, g, b, 0) or oklch(l c h / 0); `outline-hidden` is one
      const seen = (color: string) =>
        color !== 'transparent' &&
        !/^rgba\((?:[^,]+,){3}\s*0(?:\.0+)?\)$/.test(color) &&
        !/\/\s*0(?:\.0+)?\)$/.test(color);
      // A shadow is a ring when it is new on focus and one of its colours shows; one it can't parse counts as shown
      const shadowSeen = (shadow: string) => {
        const colors = shadow.match(/[a-z-]+\([^)]*\)/g) ?? [];
        return colors.length === 0 || colors.some(seen);
      };
      const ring =
        (style.outlineStyle !== 'none' &&
          parseFloat(style.outlineWidth) > 0 &&
          seen(style.outlineColor)) ||
        (style.boxShadow !== 'none' &&
          style.boxShadow !== before &&
          shadowSeen(style.boxShadow));
      const label =
        el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40);
      return {
        again: false,
        el: ring
          ? null
          : `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} ${label ?? ''}`.trim()
      };
    });
    if (stop.again) break;
    if (stop.el) bare.add(stop.el);
  }
  return [...bare].map((el) => `${where}: Tab stop with no focus ring ${el}`);
};

/** Whether Escape hides what `target` finds */
const escapeCloses = async (page: Page, target: Locator) => {
  await page.keyboard.press('Escape');
  try {
    await target.waitFor({ state: 'hidden', timeout: 2000 });
    return true;
  } catch {
    return false;
  }
};

/** What opens a pane when the view has no table row for it: a tree row, or the site button on a problem card */
const OTHER_OPENERS = [
  'main [id^="tree-row-"]',
  'main [data-problem-key] button'
];

/** Opens the first row's pane, or else the first other opener's: `none` when the view has no opener */
const openPane = async (page: Page) => {
  let row = page.locator('main tbody tr[tabindex="0"]').first();
  for (const selector of OTHER_OPENERS) {
    if (await row.count()) break;
    row = page.locator(selector).first();
  }
  if (!(await row.count())) return 'none';
  // A row's middle can be a link, which goes where it points; its corner is not
  await row.click({ position: { x: 4, y: 4 } });
  try {
    await page
      .getByRole('complementary')
      .first()
      .waitFor({ state: 'visible', timeout: 3000 });
    return 'open';
  } catch {
    return 'closed';
  }
};

/** A full load of the view, so the pane and focus left by the last step are gone */
const load = async (page: Page, path: string, before?: Step) => {
  await page.goto('about:blank');
  await page.goto(path);
  await page.locator('main').first().waitFor();
  await before?.(page);
};

/** Everything one view shows as it stands: axe, the page checks and the Tab walk */
const viewProblems = async (page: Page, where: string) => [
  ...(await axeProblems(page, where)),
  ...(await pageProblems(page, where)),
  ...(await ringProblems(page, where))
];

/** The view's first pane, if it has an opener: the same checks with the pane open, then Escape on a fresh open */
const paneProblems = async (
  page: Page,
  path: string,
  where: string,
  before?: Step
) => {
  const failed = [`${where}, pane: its opener didn't open it`];
  await load(page, path, before);
  const first = await openPane(page);
  if (first === 'none') return [];
  if (first === 'closed') return failed;
  const problems = await viewProblems(page, `${where}, pane`);
  await load(page, path, before);
  if ((await openPane(page)) !== 'open') return [...problems, ...failed];
  const pane = page.getByRole('complementary').first();
  return (await escapeCloses(page, pane))
    ? problems
    : [...problems, `${where}, pane: Escape leaves the pane open`];
};

/** Opens the settings sheet; on a phone the sidebar is folded away behind its trigger first */
const openSettings = async (page: Page) => {
  const settings = page.getByRole('button', { name: 'Settings' }).first();
  if (!(await settings.isVisible()))
    await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
  await settings.click();
};

for (const [size, viewport] of Object.entries(SIZES)) {
  test.describe(`audit at ${size}, ${viewport.width} wide`, () => {
    test.use({ viewport });
    // A view is loaded up to three times, each with axe and a walk of every Tab stop
    test.describe.configure({ timeout: 120_000 });

    for (const view of VIEWS_OF_SIZE[size as keyof typeof SIZES]) {
      test(`${view.name}, filled`, async ({ page }) => {
        const where = `${view.name} at ${viewport.width}, filled`;
        const path = `/#${view.hash}`;
        await load(page, path, view.before);
        const problems = [
          ...(await viewProblems(page, where)),
          ...(await paneProblems(page, path, where, view.before))
        ];
        expect(problems, where).toEqual([]);
      });

      // A view reached by a step shows the hash's own empty state: nothing waits, so there is no deck
      if (view.before) continue;
      test(`${view.name}, empty`, async ({ page }) => {
        const where = `${view.name} at ${viewport.width}, empty`;
        await load(page, `/?empty#${view.hash}`);
        expect(await viewProblems(page, where), where).toEqual([]);
      });
    }

    test('settings sheet', async ({ page }) => {
      const where = `settings at ${viewport.width}`;
      await page.goto('/');
      await openSettings(page);
      const sheet = page.getByRole('dialog').last();
      await sheet.waitFor();
      // The sheet slides in; check it once it has settled, never waiting on an endless animation
      await page.waitForFunction(
        () =>
          document
            .querySelector('[role="dialog"][data-state="open"]')
            ?.getAnimations({ subtree: true })
            .every(
              (a) =>
                a.playState === 'finished' ||
                a.effect?.getComputedTiming().endTime === Infinity
            ) ?? false,
        undefined,
        { timeout: 10_000 }
      );
      const problems = await viewProblems(page, where);
      expect(problems, where).toEqual([]);
      expect(
        await escapeCloses(page, sheet),
        `${where}: Escape closes the sheet`
      ).toBe(true);
    });
  });
}
