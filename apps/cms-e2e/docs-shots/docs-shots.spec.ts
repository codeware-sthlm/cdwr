// This captures screenshots rather than asserting anything
/* eslint-disable playwright/expect-expect */
import { mkdirSync } from 'fs';
import { join } from 'path';
import { setTimeout as sleep } from 'timers/promises';

import { workspaceRoot } from '@nx/devkit';
import {
  type APIRequestContext,
  type BrowserContext,
  type Page,
  test
} from '@playwright/test';

import { TEST_USERS } from '../src/helpers/login';
import { SITE_GATE_COOKIE } from '../src/helpers/site-gate';

import { type OursShot, ours, references } from './pages';

const SET = process.env['DOCS_SHOTS_SET'] ?? 'before';
const OUT_DIR = join(workspaceRoot, 'tmp', 'docs-shots', SET);

mkdirSync(OUT_DIR, { recursive: true });

/** Mobile emulates a phone, so sites serve their touch layout */
const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  mobile: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true
  }
} as const;

const SCHEMES = ['light', 'dark'] as const;

/** Time for fonts, highlighting and client rendering to settle */
const SETTLE_MS = 1_000;

/**
 * Sign in as the seeded reader and pass the site gate when one is set.
 *
 * Done per context, over the API, so the cookies are in place before the
 * first navigation: `context.request` shares the context's cookie jar, so
 * the gate's and the login's own cookies land there. Only ever used against
 * our own cms.
 */
async function signIn(context: BrowserContext) {
  const request: APIRequestContext = context.request;
  const sitePassword = process.env['SITE_GATE_PASSWORD'];

  if (sitePassword) {
    // Before the login, as the gate would answer that with its own page.
    // A wrong password redirects to the gate form, which answers 200, so
    // only the cookie says the gate opened
    const opened = await request.post('/api/site-gate', {
      form: { from: '/', password: sitePassword }
    });
    const gate = (await context.cookies()).find(
      (cookie) => cookie.name === SITE_GATE_COOKIE
    );

    if (!opened.ok() || !gate) {
      throw new Error(
        `The site gate did not open: ${opened.status()}, no gate cookie`
      );
    }
  }

  const { email, password } = TEST_USERS.reader;
  const login = await request.post('/api/users/login', {
    data: { email, password }
  });

  if (!login.ok()) {
    throw new Error(`Login failed for ${email}: ${login.status()}`);
  }
}

/** Wait for the fonts and a short settle, so client rendering has finished */
async function settle(page: Page) {
  await page.waitForLoadState('load');
  await page.evaluate(() => document.fonts.ready);
  await sleep(SETTLE_MS);
}

/** Bounded wait for the rendered Mermaid diagram; a page without one is fine */
async function waitForMermaid(page: Page) {
  await page
    .getByTestId('mermaid-diagram')
    .locator('svg')
    .first()
    .waitFor({ state: 'visible', timeout: 10_000 })
    .catch(() => {
      console.log('[docs-shots] no rendered Mermaid diagram found');
    });
}

/**
 * Open the search dialog, type the query and wait for the first result.
 * False when the dialog never opened, e.g. the key press came before the
 * listener was hydrated.
 */
async function openSearch(page: Page, query: string): Promise<boolean> {
  await page.keyboard.press('Control+k');

  const opened = await page
    .getByRole('dialog')
    .getByRole('combobox')
    .fill(query, { timeout: 15_000 })
    .then(() => true)
    .catch(() => false);

  if (!opened) return false;

  await page
    .locator('[cmdk-item]')
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
    .catch(() => {
      console.log('[docs-shots] search gave no results');
    });
  await sleep(SETTLE_MS);

  return true;
}

const pathOf = (url: URL) => url.pathname.replace(/\/+$/, '');

/**
 * Open a page and shoot it. A page that answers with anything but OK, or
 * that redirects elsewhere (a moved URL, the gate, a login), is logged and
 * left out, so one moved URL does not fail the whole run.
 */
async function capture(
  page: Page,
  target: string,
  file: string,
  { query, mermaid }: { query?: string; mermaid?: boolean } = {}
) {
  const response = await page.goto(target);

  if (!response?.ok()) {
    console.log(`skipped ${target}: ${response?.status() ?? 'no response'}`);
    return;
  }

  const landed = new URL(page.url());

  if (pathOf(landed) !== pathOf(new URL(target, landed))) {
    console.log(`skipped ${target}: redirected to ${landed.href}`);
    return;
  }

  await settle(page);

  if (mermaid) await waitForMermaid(page);

  if (query === undefined) {
    await page.screenshot({ path: file, fullPage: true });
    return;
  }

  if (!(await openSearch(page, query))) {
    console.log(`skipped ${target}: the search dialog did not open`);
    return;
  }

  // The dialog is a viewport overlay, so a full page would stretch it
  await page.screenshot({ path: file });
}

const fileFor = (
  site: string,
  name: string,
  viewport: string,
  scheme: string
) => join(OUT_DIR, `${site}-${name}-${viewport}-${scheme}.png`);

const optionsFor = (shot: OursShot) => ({
  query: shot.kind === 'search' ? shot.search : undefined,
  mermaid: shot.kind === 'mermaid'
});

for (const [viewportName, device] of Object.entries(VIEWPORTS)) {
  for (const scheme of SCHEMES) {
    test.describe(`${viewportName} ${scheme}`, () => {
      test.use({ ...device, colorScheme: scheme });

      test.describe('ours', () => {
        test.beforeEach(async ({ context }) => {
          // next-themes reads its choice from storage, ahead of the media query
          await context.addInitScript((theme) => {
            window.localStorage.setItem('theme', theme);
          }, scheme);
          await signIn(context);
        });

        for (const shot of ours) {
          test(`ours ${shot.name}`, async ({ page }) => {
            await capture(
              page,
              shot.path,
              fileFor('ours', shot.name, viewportName, scheme),
              optionsFor(shot)
            );
          });
        }
      });

      test.describe('references', () => {
        for (const shot of references) {
          test(`${shot.site} ${shot.name}`, async ({ page }) => {
            await capture(
              page,
              shot.url,
              fileFor(shot.site, shot.name, viewportName, scheme)
            );
          });
        }
      });
    });
  }
}
