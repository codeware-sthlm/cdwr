import { type Page, expect, test } from '@playwright/test';

// The Chat page in a real browser on the harness page, which reads its threads through a fake
// desk-chat and desk-command (harness/chat-fixture.ts): layout, the cards, and the markdown styles

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

const LONG_THREAD = /Why does the moon tenant keep failing/;
const LONG_TOOL = /^mcp__linear__list_issues_with_a_deliberately_long/;

// The desk's policy (apps/desk/nginx.conf) except the dev server's inline scripts and socket: the
// part that matters here is a script-src without `wasm-unsafe-eval` or `unsafe-eval`
const CSP =
  "default-src 'self'; connect-src 'self' ws://localhost:* https://*.supabase.co; img-src 'self' data:; font-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'";

type Size = typeof DESKTOP;

/** The page's console errors and uncaught errors */
const watch = (page: Page): string[] => {
  const seen: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') seen.push(message.text());
  });
  page.on('pageerror', (error) => seen.push(error.message));
  return seen;
};

/** Opens the Chat page with the control target on, under the desk's script policy */
const open = async (page: Page, size: Size) => {
  const seen = watch(page);
  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy': CSP }
      });
    }
  );
  await page.setViewportSize(size);
  await page.goto('/?chat#/chat');
  await expect(page.locator('#chat')).toBeVisible();
  return seen;
};

const panel = (page: Page) => page.getByRole('region', { name: /^Thread / });
const threads = (page: Page) =>
  page.getByRole('complementary', { name: 'Threads' });

/** Shows a thread by its title; a phone opens the list first */
const show = async (page: Page, size: Size, title: string | RegExp) => {
  if (size === PHONE && !(await threads(page).isVisible()))
    await page.getByRole('button', { name: 'Show threads' }).click();
  await threads(page)
    .locator('[data-thread]')
    .filter({ hasText: title })
    .click();
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText(
    title
  );
};

const calls = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __deskCalls: { url: string; body: unknown }[] })
        .__deskCalls
  );

const noOverflow = (page: Page) =>
  page.evaluate(() => {
    const el = document.documentElement;
    return { scroll: el.scrollWidth, client: el.clientWidth };
  });

test.describe('Chat page layout', () => {
  test('opens from the sidebar, the thread list to the right of the conversation', async ({
    page
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/?chat');
    await page.locator('[data-view="chat"]').click();
    await expect(page).toHaveURL(/#\/chat$/);
    await expect(page.locator('#chat')).toBeVisible();

    const conversation = await panel(page).boundingBox();
    const list = await threads(page).boundingBox();
    expect(list).not.toBeNull();
    expect(conversation).not.toBeNull();
    expect(list?.x ?? 0).toBeGreaterThanOrEqual(
      (conversation?.x ?? 0) + (conversation?.width ?? 0) - 1
    );
  });

  test('on a phone the list is hidden, then opens under the conversation', async ({
    page
  }) => {
    await open(page, PHONE);
    await expect(threads(page)).toBeHidden();
    await page.getByRole('button', { name: 'Show threads' }).click();
    await expect(threads(page)).toBeVisible();

    const conversation = await panel(page).boundingBox();
    const list = await threads(page).boundingBox();
    expect(list?.y ?? 0).toBeGreaterThanOrEqual(
      (conversation?.y ?? 0) + (conversation?.height ?? 0) - 1
    );

    await page.getByRole('button', { name: 'Hide threads' }).click();
    await expect(threads(page)).toBeHidden();
  });

  for (const size of [DESKTOP, PHONE])
    test(`at ${size.width}px the long titles overflow nothing, and the long tool title is not cut in the sheet`, async ({
      page
    }) => {
      await open(page, size);
      if (size === PHONE)
        await page.getByRole('button', { name: 'Show threads' }).click();
      await show(page, size, LONG_THREAD);
      const line = panel(page).locator('[data-tools-line]');
      await expect(line).toHaveText(/^1 tool call · list_issues_with/);

      const width = await noOverflow(page);
      expect(width.scroll).toBeLessThanOrEqual(width.client);

      await line.click();
      const sheet = page.getByRole('dialog', { name: 'Tool calls' });
      const tool = sheet.getByText(LONG_TOOL);
      await expect(tool).toBeVisible();
      const box = await tool.evaluate((el) => {
        const trigger = el.closest('button');
        return {
          height: el.getBoundingClientRect().height,
          line: parseFloat(getComputedStyle(el).lineHeight),
          right: el.getBoundingClientRect().right,
          triggerRight: trigger?.getBoundingClientRect().right ?? 0
        };
      });
      expect(box.right).toBeLessThanOrEqual(box.triggerRight);
      // A phone is narrower than the name, so it wraps onto more lines
      if (size === PHONE) expect(box.height).toBeGreaterThan(box.line * 1.5);
      const after = await noOverflow(page);
      expect(after.scroll).toBeLessThanOrEqual(after.client);

      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
      await expect(line).toBeFocused();
    });

  test('a turn still running shows its running tool, and an ended one shows none', async ({
    page
  }) => {
    await open(page, DESKTOP);
    await show(page, DESKTOP, 'Which tickets wait on review?');
    await expect(panel(page).locator('[data-turn-status]')).toHaveText(
      'Running list_issues…'
    );
    await show(page, DESKTOP, 'Any new Sentry issues?');
    await expect(panel(page).locator('[data-turn-status]')).toHaveCount(0);
  });

  test('the avatars sit in the header row and do not indent the body', async ({
    page
  }) => {
    await open(page, DESKTOP);
    await show(page, DESKTOP, LONG_THREAD);
    const log = page.getByRole('log');
    const body = log.getByText('Here is what');
    await expect(body).toBeVisible();

    const left = await log.evaluate((el) => el.getBoundingClientRect().left);
    // The first avatar is the user's, the second the agent's
    const avatar = log.locator('[data-slot="avatar"]').nth(1);
    await avatar.scrollIntoViewIfNeeded();
    const head = await avatar.boundingBox();
    const text = await body.boundingBox();
    expect(head).not.toBeNull();
    expect(Math.abs((text?.x ?? 0) - (head?.x ?? 0))).toBeLessThanOrEqual(2);
    // Inside the conversation's padding, not pushed in by the avatar's width
    expect((head?.x ?? 0) - left).toBeLessThanOrEqual(24);
    // The body starts below the avatar's row
    expect(text?.y ?? 0).toBeGreaterThan(
      (head?.y ?? 0) + (head?.height ?? 0) - 4
    );
  });

  test('is dark like the rest of the desk', async ({ page }) => {
    await open(page, DESKTOP);
    await show(page, DESKTOP, LONG_THREAD);
    const colours = await page.evaluate(() => {
      const channels = (colour: string) =>
        (colour.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const card = document.querySelector('#chat [data-slot="card"]');
      return {
        body: channels(getComputedStyle(document.body).backgroundColor),
        card: channels(
          card ? getComputedStyle(card).backgroundColor : 'rgb(255 255 255)'
        )
      };
    });
    for (const channel of [...colours.body, ...colours.card])
      expect(channel).toBeLessThan(60);
  });
});

test.describe('Chat cards', () => {
  test('File sends the chat-file command and the draft reads as filed', async ({
    page
  }) => {
    await open(page, DESKTOP);
    await show(page, DESKTOP, LONG_THREAD);
    const draft = page.locator('[data-ticket-draft]');
    await expect(draft).toBeVisible();
    await draft.getByRole('button', { name: 'File ticket' }).click();
    await expect(draft.getByText('Ticket filed')).toBeVisible();

    const sent = (await calls(page)).filter((c) =>
      c.url.endsWith('/desk-command')
    );
    expect(sent.map((c) => c.body)).toEqual([
      {
        host: 'nuc',
        kind: 'chat-file',
        args: { thread: '3f2a9c1e-7b4d-4e8a-9c3b-1a2b3c4d5e01', event: 5 }
      }
    ]);
  });

  test('a valid command sends with the controls host, an invalid one cannot, and Dismiss collapses it', async ({
    page
  }) => {
    await open(page, DESKTOP);
    await show(page, DESKTOP, LONG_THREAD);
    const cards = page.locator('[data-command-card]');
    await expect(cards).toHaveCount(2);

    const valid = cards.nth(0);
    // A restart is a production command: Send… asks for the tenant before it sends
    const send = valid.getByRole('button', { name: 'Send…' });
    await expect(send).toBeEnabled();
    await send.click();
    await valid.getByLabel('Type moon to confirm').fill('moon');
    await valid
      .getByRole('button', { name: 'Confirm: Restart cdwr-cms-moon' })
      .click();
    await expect(
      valid.getByText('Sent, the scheduler applies it next')
    ).toBeVisible();
    const sent = (await calls(page)).filter((c) =>
      c.url.endsWith('/desk-command')
    );
    expect(sent.map((c) => c.body)).toEqual([
      {
        host: 'nuc',
        kind: 'restart',
        args: { tenant: 'moon', app: 'cdwr-cms-moon', sha: null }
      }
    ]);

    const invalid = cards.nth(1);
    await expect(invalid.getByRole('button', { name: 'Send' })).toBeDisabled();
    await expect(invalid.locator('[data-production]')).toHaveCount(0);
    await expect(
      invalid.getByText('restart takes a tenant, a cms app and a sha or null')
    ).toBeVisible();
    await invalid.getByRole('button', { name: 'Dismiss' }).click();
    await expect(cards).toHaveCount(1);
    await expect(page.getByText(/^Dismissed: restart/)).toBeVisible();
  });

  test('Apply sends the chat-edit command and the edit reads as applied', async ({
    page
  }) => {
    await open(page, DESKTOP);
    await show(page, DESKTOP, LONG_THREAD);
    const edit = page.locator('[data-ticket-edit]');
    await expect(edit).toBeVisible();
    await expect(edit.locator('del')).toHaveText(
      'The pane shows only the latest probe.'
    );
    await expect(edit.getByText('COD-12')).toBeVisible();
    await edit.getByRole('button', { name: 'Apply' }).click();
    await expect(edit.getByText('Applied', { exact: true })).toBeVisible();

    const sent = (await calls(page)).filter((c) =>
      c.url.endsWith('/desk-command')
    );
    expect(sent.map((c) => c.body)).toEqual([
      {
        host: 'nuc',
        kind: 'chat-edit',
        args: { thread: '3f2a9c1e-7b4d-4e8a-9c3b-1a2b3c4d5e01', event: 21 }
      }
    ]);
  });

  test('at 390px the cards sit inside the screen, the long edit folds, and a wrong tenant sends nothing', async ({
    page
  }) => {
    await open(page, PHONE);
    await show(page, PHONE, LONG_THREAD);
    const log = page.getByRole('log');
    const edit = log.locator('[data-ticket-edit]');
    await edit.scrollIntoViewIfNeeded();
    await expect(edit.locator('ins')).toHaveClass(/line-clamp-3/);
    await edit.getByRole('button', { name: 'Show more' }).click();
    await expect(edit.locator('ins')).not.toHaveClass(/line-clamp-3/);

    const production = log.locator('[data-command-card]').first();
    await production.scrollIntoViewIfNeeded();
    await expect(production.locator('[data-production]')).toBeVisible();
    await production.getByRole('button', { name: 'Send…' }).click();
    await production.getByLabel('Type moon to confirm').fill('mon');
    await expect(
      production.getByRole('button', { name: 'Confirm: Restart cdwr-cms-moon' })
    ).toBeDisabled();

    const width = await noOverflow(page);
    expect(width.scroll).toBeLessThanOrEqual(width.client);
    expect(
      (await calls(page)).filter((c) => c.url.endsWith('/desk-command'))
    ).toEqual([]);
  });

  test('a closed thread has a badge and a note, no composer, and starts a new thread', async ({
    page
  }) => {
    await open(page, DESKTOP);
    await show(page, DESKTOP, 'An old thread from last week');
    const conversation = panel(page);
    await expect(
      conversation.getByText('closed', { exact: true })
    ).toBeVisible();
    await expect(conversation.getByText(/This thread is closed/)).toBeVisible();
    await expect(
      conversation.getByPlaceholder('Message the agent…')
    ).toHaveCount(0);
    await conversation
      .getByRole('button', { name: 'Start a new thread' })
      .click();
    await expect(conversation.getByRole('heading', { level: 2 })).toHaveText(
      'New thread'
    );
    await expect(
      conversation.getByPlaceholder('Message the agent…')
    ).toBeVisible();
  });
});

const sentTo = async (page: Page, action: string) =>
  (await calls(page))
    .filter((c) => c.url.endsWith('/desk-chat'))
    .map((c) => c.body as Record<string, unknown>)
    .filter((b) => b.action === action);

test.describe('Chat threads: close, labels and search', () => {
  test('Close makes a thread read-only and Reopen brings the composer back', async ({
    page
  }) => {
    await open(page, DESKTOP);
    await show(page, DESKTOP, 'Merge COD-3');
    const conversation = panel(page);
    await conversation.getByRole('button', { name: 'Close thread' }).click();
    await expect(conversation.getByText(/This thread is closed/)).toBeVisible();
    await expect(
      conversation.getByPlaceholder('Message the agent…')
    ).toHaveCount(0);
    await conversation.getByRole('button', { name: 'Reopen thread' }).click();
    await expect(
      conversation.getByPlaceholder('Message the agent…')
    ).toBeVisible();
    await expect(
      conversation.getByRole('button', { name: 'Close thread' })
    ).toBeVisible();
    expect(
      (await sentTo(page, 'close')).length +
        (await sentTo(page, 'reopen')).length
    ).toBe(2);
  });

  test('a label is added on Enter and removed with its chip', async ({
    page
  }) => {
    await open(page, DESKTOP);
    await show(page, DESKTOP, LONG_THREAD);
    const conversation = panel(page);
    const box = conversation.getByRole('combobox', { name: 'Add a label' });
    await box.fill('Ops');
    await box.press('Enter');
    await expect(conversation.locator('[data-label="ops"]')).toBeVisible();
    await expect(box).toHaveValue('');
    expect((await sentTo(page, 'label')).at(-1)).toMatchObject({
      labels: ['health', 'moon', 'ops']
    });
    await conversation
      .getByRole('button', { name: 'Remove label moon' })
      .click();
    await expect(conversation.locator('[data-label="moon"]')).toHaveCount(0);

    // A label the function would refuse shows its note and keeps the text
    await box.fill('Not a label!');
    await box.press('Enter');
    await expect(conversation.locator('[data-action-note]')).toContainText(
      'at most 8 labels'
    );
    await expect(box).toHaveValue('Not a label!');
  });

  test('a label suggestion applies only when its chip is pressed, and then goes', async ({
    page
  }) => {
    await open(page, DESKTOP);
    await show(page, DESKTOP, LONG_THREAD);
    const card = page.locator('[data-label-suggestion]');
    // `moon` is on the thread already
    await expect(card.getByRole('button')).toHaveText(['ops', 'Ignore']);
    expect(await sentTo(page, 'label')).toEqual([]);
    await card.getByRole('button', { name: 'ops' }).click();
    await expect(card).toHaveCount(0);
    await expect(panel(page).locator('[data-label="ops"]')).toBeVisible();
    expect((await sentTo(page, 'label')).at(-1)).toMatchObject({
      labels: ['health', 'moon', 'ops']
    });
  });

  test('Ignore hides a suggestion and sends nothing', async ({ page }) => {
    await open(page, DESKTOP);
    await show(page, DESKTOP, LONG_THREAD);
    await page
      .locator('[data-label-suggestion]')
      .getByRole('button', { name: 'Ignore' })
      .click();
    await expect(page.locator('[data-label-suggestion]')).toHaveCount(0);
    expect(await sentTo(page, 'label')).toEqual([]);
  });

  test('the list filters by status and by label, and keeps the choice after a reload', async ({
    page
  }) => {
    await open(page, DESKTOP);
    const rows = threads(page).locator('[data-thread]');
    await expect(rows).toHaveCount(6);
    await threads(page).getByRole('radio', { name: 'Closed' }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toHaveText(/An old thread from last week/);
    await page.reload();
    await expect(page.locator('#chat')).toBeVisible();
    await expect(rows).toHaveCount(1);
    await threads(page).getByRole('radio', { name: 'All' }).click();
    await threads(page).locator('[data-label-filter="sentry"]').click();
    await expect(rows).toHaveCount(2);
    await threads(page).locator('[data-label-filter="moon"]').click();
    await expect(rows).toHaveCount(3);
  });

  for (const size of [DESKTOP, PHONE])
    test(`at ${size.width}px a search lists the matching messages, a hit opens its thread and nothing overflows`, async ({
      page
    }) => {
      await open(page, size);
      if (size === PHONE)
        await page.getByRole('button', { name: 'Show threads' }).click();
      await threads(page).getByRole('searchbox').fill('digest');
      const hits = threads(page).getByRole('region', { name: 'Messages' });
      await expect(hits.locator('[data-hit]')).not.toHaveCount(0);
      const width = await noOverflow(page);
      expect(width.scroll).toBeLessThanOrEqual(width.client);
      expect((await sentTo(page, 'search')).at(-1)).toEqual({
        action: 'search',
        query: 'digest'
      });
      await hits.locator('[data-hit]').first().click();
      await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText(
        'Draft a ticket for the digest'
      );
    });

  test('on a phone the label editor and the filters overflow nothing', async ({
    page
  }) => {
    await open(page, PHONE);
    await page.getByRole('button', { name: 'Show threads' }).click();
    await show(page, PHONE, LONG_THREAD);
    await expect(panel(page).locator('[data-labels]')).toBeVisible();
    await expect(threads(page).locator('[data-thread-filters]')).toBeVisible();
    const width = await noOverflow(page);
    expect(width.scroll).toBeLessThanOrEqual(width.client);
  });
});

test.describe('Chat on a phone', () => {
  test('Ask from a waiting item opens a new thread with the item on top', async ({
    page
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/?chat#/waiting');
    // A card with an open thread resumes it instead
    await expect(page.getByTestId('phone-item').first()).toBeVisible();
    const card = page
      .getByTestId('phone-item')
      .filter({ hasNot: page.locator('[data-card-chat]') })
      .first();
    await expect(card).toBeVisible();
    const ticket = (await card.getAttribute('data-ticket')) ?? '';
    expect(ticket).toMatch(/^COD-/);
    await card.getByRole('button', { name: 'Ask' }).click();

    await expect(page.locator('#chat')).toBeVisible();
    await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText(
      'New thread'
    );
    const pin = page.getByTestId('chat-pin');
    await expect(pin).toBeVisible();
    await expect(pin).toContainText(ticket);
    const width = await noOverflow(page);
    expect(width.scroll).toBeLessThanOrEqual(width.client);
  });

  test('a waiting item with an open thread shows the chat icon, and Ask resumes the thread', async ({
    page
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/?chat#/waiting');
    const card = page
      .getByTestId('phone-item')
      .filter({ has: page.locator('[data-card-chat]') })
      .first();
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Ask' }).click();

    await expect(page.locator('#chat')).toBeVisible();
    await expect(panel(page).getByRole('heading', { level: 2 })).not.toHaveText(
      'New thread'
    );
    const width = await noOverflow(page);
    expect(width.scroll).toBeLessThanOrEqual(width.client);
  });

  test('the message box sits flush on the tab bar while the thread scrolls behind it', async ({
    page
  }) => {
    await open(page, PHONE);
    await show(page, PHONE, LONG_THREAD);
    await page.evaluate(() => window.scrollTo(0, 0));
    const composer = page
      .getByPlaceholder('Message the agent…')
      .locator('xpath=ancestor::div[contains(@class, "sticky")]');
    const bar = page.getByRole('navigation', { name: 'Sections' });
    await expect(composer).toBeVisible();
    const box = await composer.boundingBox();
    const tabs = await bar.boundingBox();
    expect(box).not.toBeNull();
    expect(tabs).not.toBeNull();
    expect(
      Math.abs((box?.y ?? 0) + (box?.height ?? 0) - (tabs?.y ?? 0))
    ).toBeLessThanOrEqual(1);
  });
});

test.describe('Chat markdown', () => {
  test("carries streamdown's styles, and shiki raises no CSP or WASM error under the desk's script policy", async ({
    page
  }) => {
    const seen = await open(page, DESKTOP);
    await show(page, DESKTOP, LONG_THREAD);
    const log = page.getByRole('log');
    await expect(log.getByText('Here is what')).toBeVisible();

    // Preflight clears a list's bullets; only streamdown's own classes bring them back
    const bullets = await log
      .locator('ul')
      .first()
      .evaluate((el) => getComputedStyle(el).listStyleType);
    expect(bullets).toBe('disc');

    // The highlighted code block, painted by shiki's tokens
    const code = log.locator('pre').filter({ hasText: 'const waiting' });
    await expect(code).toBeVisible();
    await expect
      .poll(() =>
        code.locator('span[style*="color"], span[style*="--"]').count()
      )
      .toBeGreaterThan(0);

    expect(
      seen.filter((text) => /wasm|csp|content security/i.test(text))
    ).toEqual([]);
  });
});

test.describe('Quick capture on a phone', () => {
  test('Capture opens a new thread with the draft text in a focused box, and the mic appends what it heard', async ({
    page
  }) => {
    // A recognition that reports one final result as soon as it starts
    await page.addInitScript(() => {
      class FakeRecognition {
        lang = '';
        interimResults = false;
        continuous = true;
        onresult: ((event: unknown) => void) | null = null;
        onend: (() => void) | null = null;
        start() {
          setTimeout(() => {
            this.onresult?.({
              resultIndex: 0,
              results: [{ isFinal: true, 0: { transcript: 'fix the search' } }]
            });
            this.onend?.();
          }, 0);
        }
        stop() {
          this.onend?.();
        }
        abort() {
          this.onend?.();
        }
      }
      Object.defineProperty(window, 'SpeechRecognition', {
        value: FakeRecognition
      });
    });
    await open(page, PHONE);
    await page.getByRole('button', { name: 'Capture' }).click();

    const box = page.getByPlaceholder('Message the agent…');
    await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText(
      'New thread'
    );
    await expect(box).toHaveValue('Draft a ticket: ');
    await expect(box).toBeFocused();

    await page.getByRole('button', { name: 'Dictate' }).click();
    await expect(box).toHaveValue('Draft a ticket: fix the search');
    // Nothing posts until it is sent
    expect(await sentTo(page, 'post')).toEqual([]);
    const width = await noOverflow(page);
    expect(width.scroll).toBeLessThanOrEqual(width.client);
  });
});
