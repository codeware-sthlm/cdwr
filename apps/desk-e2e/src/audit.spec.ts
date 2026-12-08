import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { type Locator, type Page, type TestInfo, test } from '@playwright/test';

import {
  ACTIVITY_TABS,
  AGENT_TABS,
  PAGES,
  QUEUE_TABS,
  SITES_TABS,
  hashOfActivity,
  hashOfAgent,
  hashOfGuard,
  hashOfQueue,
  hashOfSentry,
  hashOfSites,
  hashOfView
} from '../../desk/src/desk/state';

// An accessibility and visual audit of every desk page and tab (COD-1009). It records what it
// finds, a screenshot and a JSON report per view, and never fails on a finding

const SIZES = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 }
} as const;

type View = { name: string; hash: string };

/** Every page and tab the desk's hash names, read from `state.ts` so a new tab is not missed */
const VIEWS: View[] = [
  ...PAGES.flatMap((page): View[] => {
    switch (page) {
      case 'needs':
        return [
          { name: 'needs', hash: hashOfQueue({ tab: 'needs', ticket: null }) }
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
      default:
        return [{ name: page, hash: hashOfView(page) }];
    }
  }),
  { name: 'tree', hash: hashOfView('tree') }
];

/** Where the reports go: one folder in the project's output directory, kept across tests */
const outDir = (info: TestInfo) => {
  const dir = join(info.project.outputDir, 'audit');
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** The checks axe misses, read from the page as it stands */
const pageChecks = (page: Page) =>
  page.evaluate(() => {
    const doc = document.scrollingElement ?? document.documentElement;
    const unnamed = [...document.querySelectorAll('button, [role="button"]')]
      .filter((el) => {
        const text = el.textContent?.trim() ?? '';
        const named =
          el.getAttribute('aria-label') ||
          el.getAttribute('aria-labelledby') ||
          el.getAttribute('title');
        return !text && !named && (el as HTMLElement).offsetParent !== null;
      })
      .map((el) => el.outerHTML.slice(0, 200));
    return {
      sideways: doc.scrollWidth > doc.clientWidth,
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      unnamedIconButtons: unnamed
    };
  });

/** The first 15 Tab stops: what each is, whether it shows a ring, and whether it went back up the page */
const tabWalk = async (page: Page) => {
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  const stops: {
    el: string;
    ring: boolean;
    backwards: boolean;
  }[] = [];
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press('Tab');
    stops.push(
      await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        const w = window as unknown as { __auditPrev?: Element | null };
        const prev = w.__auditPrev ?? null;
        w.__auditPrev = el;
        if (!el || el === document.body)
          return { el: 'body', ring: false, backwards: false };
        const style = getComputedStyle(el);
        const ring =
          (style.outlineStyle !== 'none' &&
            parseFloat(style.outlineWidth) > 0) ||
          style.boxShadow !== 'none';
        const backwards =
          prev !== null &&
          prev !== el &&
          (el.compareDocumentPosition(prev) &
            Node.DOCUMENT_POSITION_FOLLOWING) !==
            0;
        const label =
          el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40);
        return {
          el: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} ${label ?? ''}`.trim(),
          ring,
          backwards
        };
      })
    );
  }
  return {
    stops,
    noRing: stops.filter((s) => s.el !== 'body' && !s.ring).map((s) => s.el),
    backwards: stops.filter((s) => s.backwards).map((s) => s.el)
  };
};

/** Records one view as it stands: a full-page screenshot, axe, and the extra checks; `after` runs once the shot is taken, so a check that moves focus doesn't show in it */
const record = async (
  page: Page,
  info: TestInfo,
  slug: string,
  after: () => Promise<Record<string, unknown>> = async () => ({})
) => {
  const dir = outDir(info);
  await page.screenshot({ path: join(dir, `${slug}.png`), fullPage: true });
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  const report = {
    slug,
    url: page.url(),
    violations: axe.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => ({
        target: n.target.join(' '),
        summary: n.failureSummary
      }))
    })),
    ...(await pageChecks(page)),
    ...(await after())
  };
  writeFileSync(join(dir, `${slug}.json`), JSON.stringify(report, null, 2));
  return report;
};

/** What opens a pane when the view has no table row for it: a tree row, or the site button on a problem card */
const OTHER_OPENERS = [
  'main [id^="tree-row-"]',
  'main [data-problem-key] button'
];

/** Opens the first row's pane, or else the first other opener's, if the view has one */
const openPane = async (page: Page) => {
  let row = page.locator('main tbody tr[tabindex="0"]').first();
  for (const selector of OTHER_OPENERS) {
    if (await row.count()) break;
    row = page.locator(selector).first();
  }
  if (!(await row.count())) return null;
  const pane = page.getByRole('complementary').first();
  const opened = async (timeout: number) => {
    try {
      await pane.waitFor({ state: 'visible', timeout });
      return true;
    } catch {
      return false;
    }
  };
  await row.click();
  // A row's middle can be a link, which goes where it points; its corner is not
  if (!(await opened(1000))) {
    await row.click({ position: { x: 4, y: 4 } });
    if (!(await opened(3000))) return { opened: false };
  }
  return { opened: true, name: await pane.getAttribute('aria-label') };
};

/** A full load of the view, so the pane and focus left by the last step are gone */
const load = async (page: Page, path: string) => {
  await page.goto('about:blank');
  await page.goto(path);
  await page.locator('main').first().waitFor();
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

for (const [size, viewport] of Object.entries(SIZES)) {
  test.describe(`audit at ${size}`, () => {
    test.use({ viewport });
    // Each view is recorded up to four times, each with axe and a walk of 15 Tab stops
    test.describe.configure({ timeout: 120_000 });

    for (const view of VIEWS) {
      test(`${view.name}`, async ({ page }, info) => {
        await load(page, `/#${view.hash}`);
        await record(page, info, `${size}-${view.name}`, async () => ({
          tab: await tabWalk(page)
        }));

        await load(page, `/#${view.hash}`);
        const pane = await openPane(page);
        if (pane?.opened) {
          await record(page, info, `${size}-${view.name}-pane`, async () => ({
            pane,
            tab: await tabWalk(page)
          }));
          await load(page, `/#${view.hash}`);
          await openPane(page);
          writeFileSync(
            join(outDir(info), `${size}-${view.name}-escape.json`),
            JSON.stringify({
              escapeCloses: await escapeCloses(
                page,
                page.getByRole('complementary').first()
              )
            })
          );
        }

        await load(page, `/?empty#${view.hash}`);
        await record(page, info, `${size}-${view.name}-empty`);
      });
    }

    test('settings sheet', async ({ page }, info) => {
      await page.goto('/');
      const settings = page.getByRole('button', { name: 'Settings' }).first();
      // On a phone the sidebar is folded away behind its trigger
      if (!(await settings.isVisible()))
        await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
      await settings.click();
      const sheet = page.getByRole('dialog').last();
      await sheet.waitFor();
      // The sheet slides in; shoot it once it has settled
      await page.waitForFunction(
        () =>
          document
            .querySelector('[role="dialog"][data-state="open"]')
            ?.getAnimations({ subtree: true })
            .every((a) => a.playState === 'finished') ?? false
      );
      await record(page, info, `${size}-settings`, async () => ({
        tab: await tabWalk(page),
        escapeCloses: await escapeCloses(page, sheet)
      }));
    });
  });
}
