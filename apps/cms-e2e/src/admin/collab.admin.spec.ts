/**
 * Admin UI — live collaborative editing
 *
 * Two editors (titan, an admin, and phobos, a user, both on moon) open the same
 * page in separate browser contexts. The specs check what each sees of the
 * other: presence, field edits, layout blocks, rich text, saves and the late
 * joiner's catch-up, and that autosave stays out of the way.
 *
 * The page is created through the REST API and deleted afterwards. Nothing is
 * saved from the forms except in the save test, so the tests do not depend on
 * each other's changes.
 */

import type { Page as PageDoc } from '@codeware/shared/util/payload-types';
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { expect, test } from '../fixtures';
import { type TestUser, loginAs } from '../helpers/login';
import { withTenantAdmin } from '../helpers/with-tenant-admin';

const SLUG = `e2e-collab-${Date.now()}`;

/** Names of the seeded users as peers see them */
const NAMES = {
  tenantAdmin: 'Titan Moon',
  tenantUser: 'Phobos Moon',
  multiAdmin: 'Black Hole'
} as const satisfies Partial<Record<TestUser, string>>;

type Editor = { context: BrowserContext; page: Page };

let pageId: number;

/** Contexts a test opened, closed after it so a failure leaves none behind */
const opened: BrowserContext[] = [];

/** A value unique to the call, so a test never matches a leftover */
const unique = (prefix: string) => `${prefix} ${Date.now()}`;

const header = (page: Page) => page.locator('#field-header');

/** Disabled while the form is unmodified, as Payload has it */
const saveDraft = (page: Page) =>
  page.getByRole('button', { name: 'Save Draft' });

/** The top-level layout rows, not the blocks nested in a column */
const layoutRows = (page: Page) => page.locator('[id^="layout-row-"]');

const spacingRows = (page: Page) =>
  layoutRows(page).filter({ hasText: 'Empty Spacing' });

/** Opens the editor as the user and waits for the form to render */
const openEditor = async (
  browser: Browser,
  user: keyof typeof NAMES
): Promise<Editor> => {
  const context = await browser.newContext();
  opened.push(context);
  const page = await context.newPage();

  await loginAs(page, user, { navigate: false });
  await page.goto(`/admin/collections/pages/${pageId}`);
  await expect(header(page)).toBeVisible();

  return { context, page };
};

/** The avatar button of a peer, named as the follow action */
const peerAvatar = (page: Page, user: keyof typeof NAMES) =>
  page.getByRole('button', { name: `Follow ${NAMES[user]}` });

/** Both editors open and aware of each other, as the edit sync needs */
const openPair = async (browser: Browser) => {
  const a = await openEditor(browser, 'tenantAdmin');
  const b = await openEditor(browser, 'tenantUser');

  await expect(peerAvatar(a.page, 'tenantUser')).toBeVisible();
  await expect(peerAvatar(b.page, 'tenantAdmin')).toBeVisible();

  return { a, b };
};

/** The rich text editor of the first column of the first layout row */
const richText = (page: Page) =>
  layoutRows(page).first().locator('[contenteditable="true"]').first();

/** Rows start collapsed, so open the content block and its first column */
const openColumn = async (page: Page) => {
  const toggles = layoutRows(page).first().locator('.collapsible__toggle');

  await toggles.first().click();
  await expect(toggles.nth(1)).toBeVisible();
  await toggles.nth(1).click();
  await expect(richText(page)).toBeVisible();
};

test.describe('/admin — live collaborative editing', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test.describe.configure({ timeout: 90_000 });

  test.beforeAll(async ({ browser }) => {
    await withTenantAdmin(browser, async (admin) => {
      const res = await admin.request.post('/api/pages', {
        data: {
          name: 'E2E Collab Page',
          slug: SLUG,
          header: 'Initial header',
          layout: [{ blockType: 'content', columns: [{ size: 'full' }] }],
          _status: 'draft'
        }
      });
      expect(res.status(), await res.text()).toBe(201);
      pageId = ((await res.json()) as { doc: PageDoc }).doc.id;
    });
  });

  test.afterEach(async () => {
    await Promise.all(opened.splice(0).map((context) => context.close()));
  });

  test.afterAll(async ({ browser }) => {
    if (!pageId) return;

    await withTenantAdmin(browser, async (admin) => {
      await admin.request.delete(`/api/pages/${pageId}`);
    });
  });

  test('each editor sees the other one present', async ({ browser }) => {
    const { a, b } = await openPair(browser);

    await expect(peerAvatar(a.page, 'tenantUser')).toBeVisible();
    await expect(peerAvatar(b.page, 'tenantAdmin')).toBeVisible();
  });

  test('a typed field value reaches the other editor', async ({ browser }) => {
    const { a, b } = await openPair(browser);
    const value = unique('Header');

    await expect(saveDraft(b.page)).toBeDisabled();

    await header(a.page).fill(value);

    await expect(header(b.page)).toHaveValue(value);
    // The remote edit leaves the form with unsaved changes
    await expect(saveDraft(b.page)).toBeEnabled();
  });

  test('an added block and its removal reach the other editor', async ({
    browser
  }) => {
    const { a, b } = await openPair(browser);

    await expect(layoutRows(a.page)).toHaveCount(1);
    await expect(layoutRows(b.page)).toHaveCount(1);

    await a.page.getByRole('button', { name: 'Add block' }).click();
    await a.page
      .locator('.drawer')
      .getByRole('button', { name: /Empty Spacing/ })
      .first()
      .click();

    await expect(layoutRows(a.page)).toHaveCount(2);
    await expect(layoutRows(b.page)).toHaveCount(2);
    await expect(spacingRows(a.page)).toHaveCount(1);
    await expect(spacingRows(b.page)).toHaveCount(1);

    await spacingRows(a.page).locator('.array-actions__button').first().click();
    // The row menu opens in a portal on the body, outside the row
    await a.page.locator('.popup__content .array-actions__remove').click();

    await expect(layoutRows(a.page)).toHaveCount(1);
    await expect(layoutRows(b.page)).toHaveCount(1);
    await expect(spacingRows(b.page)).toHaveCount(0);
  });

  test('rich text typed in a column reaches the other editor on blur', async ({
    browser
  }) => {
    const { a, b } = await openPair(browser);
    const text = unique('Column text');

    await openColumn(a.page);
    await openColumn(b.page);

    await richText(a.page).click();
    await a.page.keyboard.type(text);
    // Rich text is sent when the field is left
    await header(a.page).focus();

    await expect(richText(b.page)).toContainText(text);
  });

  test('a save is announced to the other editor, who is then clean', async ({
    browser
  }) => {
    const { a, b } = await openPair(browser);
    const value = unique('Saved header');

    await header(a.page).fill(value);
    await expect(header(b.page)).toHaveValue(value);
    await expect(saveDraft(b.page)).toBeEnabled();

    await saveDraft(a.page).click();

    await expect(
      b.page.getByText(`${NAMES.tenantAdmin} saved`, { exact: true })
    ).toBeVisible();
    await expect(saveDraft(b.page)).toBeDisabled();
    await expect(header(b.page)).toHaveValue(value);
  });

  test('a late joiner gets the unsaved edits of the editor already there', async ({
    browser
  }) => {
    const a = await openEditor(browser, 'tenantAdmin');
    const value = unique('Unsaved header');

    // Alone, the editor autosaves every 3 s; on a slow runner the draft would
    // hold the edit before the joiner loads it, leaving nothing unsaved to sync
    await a.page.route(/\/api\/pages\/.*autosave=true/, (route) =>
      route.abort()
    );

    await header(a.page).fill(value);
    await expect(saveDraft(a.page)).toBeEnabled();

    const c = await openEditor(browser, 'multiAdmin');

    await expect(header(c.page)).toHaveValue(value);
    await expect(saveDraft(c.page)).toBeEnabled();
  });

  test('autosave is paused while another editor is on the document', async ({
    browser
  }) => {
    const { a, b } = await openPair(browser);
    const autosaves: string[] = [];
    const watch = (page: Page) =>
      page.on('request', (request) => {
        const url = request.url();
        if (url.includes(`/api/pages/${pageId}`) && /autosave=true/.test(url)) {
          autosaves.push(`${request.method()} ${url}`);
        }
      });

    watch(a.page);
    watch(b.page);

    const value = unique('Autosave header');
    await header(a.page).fill(value);
    await expect(header(b.page)).toHaveValue(value);

    // The page's autosave interval is 3 s, so give it time to have fired
    await a.page.waitForTimeout(5_000);

    expect(autosaves).toEqual([]);
  });
});
