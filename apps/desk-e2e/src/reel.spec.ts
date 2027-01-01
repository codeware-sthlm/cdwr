import { type Page, expect, test } from '@playwright/test';

// The Cinema page's two layouts, measured in a real browser on the harness page: from 1280 the
// filmstrip above the stage with the Screenings panel to its right, one card a screen below it

const DESKTOP = { width: 1440, height: 900 };
const JUST_BELOW = { width: 1279, height: 900 };
const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 375, height: 667 };

/** A 1×1 PNG for every card image, which the harness does not serve */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

const open = async (page: Page, size: typeof DESKTOP, hash = '') => {
  await page.route('**/shots/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: PNG })
  );
  await page.setViewportSize(size);
  await page.goto(`/#/cinema${hash}`);
  const stage = page.locator('[data-stage]');
  await expect(stage).toBeVisible();
  return stage;
};

test.describe('Cinema reel', () => {
  test('on a desktop the filmstrip sits above the stage and the Screenings panel beside it, before and after split in one shot', async ({
    page
  }) => {
    const stage = await open(page, DESKTOP);
    const strip = page.getByRole('navigation', { name: "Today's reel" });
    const panel = page.getByRole('complementary', { name: 'Screenings' });
    await expect(strip).toBeVisible();
    await expect(panel).toBeVisible();

    const bar = await strip.boundingBox();
    const box = await stage.boundingBox();
    const side = await panel.boundingBox();
    expect((bar?.y ?? 0) + (bar?.height ?? 0)).toBeLessThanOrEqual(box?.y ?? 0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(side?.x ?? 0);

    // Shut, the panel hands the earlier days to a menu on the filmstrip
    await expect(
      strip.getByRole('button', { name: 'Earlier screenings' })
    ).toHaveCount(0);
    await page
      .locator('#cinema')
      .getByRole('button', { name: 'Overview', exact: true })
      .click();
    await expect(panel).toBeHidden();
    await expect(
      strip.getByRole('button', { name: 'Earlier screenings' })
    ).toBeVisible();

    // The first card to decide is on the stage under its ticket's title, both sides in one shot split at the middle
    await expect(stage.getByRole('heading')).toHaveText('Title of COD-50');
    const handle = stage.getByRole('slider', {
      name: 'Split between before and after'
    });
    await expect(handle).toHaveAttribute('aria-valuenow', '50');
    await expect(stage.locator('[data-side]')).toHaveCount(0);
    await expect(
      stage.getByRole('button', { name: 'Enlarge COD-50 before' })
    ).toBeVisible();
    await expect(
      stage.getByRole('button', { name: 'wrong direction' })
    ).toBeVisible();
    await expect(stage.getByRole('radio', { name: 'Before' })).toBeHidden();
  });

  test('a drag moves the split line, and the keys on its handle move it without deciding', async ({
    page
  }) => {
    const stage = await open(page, DESKTOP);
    const split = stage.locator('[data-reel-split]');
    const handle = stage.getByRole('slider', {
      name: 'Split between before and after'
    });
    const box = (await split.boundingBox()) ?? {
      x: 0,
      y: 0,
      width: 0,
      height: 0
    };
    const y = box.y + 20;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 4, y, { steps: 5 });
    await page.mouse.up();
    await expect(handle).toHaveAttribute('aria-valuenow', '25');

    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await expect(handle).toHaveAttribute('aria-valuenow', '30');
    await page.keyboard.press('Space');
    await expect(handle).toHaveAttribute('aria-valuenow', '100');
    // The same card is still on the stage, to decide
    await expect(stage).toHaveAttribute('data-stage', 'COD-50');
    await expect(
      stage.getByRole('button', { name: 'wrong direction' })
    ).toBeVisible();
  });

  test('a click on a shot opens it full screen and Escape closes it', async ({
    page
  }) => {
    const stage = await open(page, DESKTOP);
    await stage.getByRole('button', { name: 'Enlarge COD-50 after' }).click();
    const viewer = page.getByRole('dialog');
    await expect(viewer).toBeVisible();
    await expect(viewer.getByRole('heading')).toHaveText('After · COD-50');
    await page.keyboard.press('Escape');
    await expect(viewer).toBeHidden();
  });

  test('j moves to the next card and puts it in the hash', async ({ page }) => {
    const stage = await open(page, DESKTOP);
    await page.locator('body').press('j');
    await expect(page).toHaveURL(/#\/cinema\/COD-53$/);
    await expect(stage.locator('pre')).toContainText('shotUrl(base, path)');
  });

  test('an older Suggestions tab hash lands on the Cinema hash with the card on the stage', async ({
    page
  }) => {
    await page.route('**/shots/**', (route) =>
      route.fulfill({ contentType: 'image/png', body: PNG })
    );
    await page.setViewportSize(DESKTOP);
    await page.goto('/#/queue/ideas/COD-53');
    await expect(page.locator('[data-stage="COD-53"]')).toBeVisible();
    await expect(page).toHaveURL(/#\/cinema\/COD-53$/);
  });

  // Cinema is a desktop page: the phone has no reel and lands on the Overview
  for (const size of [PHONE, SMALL_PHONE]) {
    test(`at ${size.width}px the Cinema hash redirects to the Overview`, async ({
      page
    }) => {
      await page.setViewportSize(size);
      await page.goto('/#/cinema');
      await expect(page.locator('main#overview')).toBeVisible();
      await expect(page.locator('[data-stage]')).toHaveCount(0);
    });
  }

  test('on a phone a Cinema hash for a card opens its ticket on Tickets', async ({
    page
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/#/cinema/COD-53');
    await expect(page).toHaveURL(/#\/tickets\/COD-53$/);
    await expect(page.locator('[data-stage]')).toHaveCount(0);
  });

  test('one pixel below the desktop width it keeps the phone layout', async ({
    page
  }) => {
    const stage = await open(page, JUST_BELOW);
    await expect(
      page.getByRole('navigation', { name: "Today's reel" })
    ).toBeHidden();
    await expect(stage.locator('[data-reel-split]')).toBeVisible();
    await expect(stage.getByRole('radio', { name: 'Before' })).toHaveCount(0);
  });

  test('a decided card shows its word instead of the buttons', async ({
    page
  }) => {
    const stage = await open(page, DESKTOP, '/COD-51');
    await expect(stage.getByText('no · not worth it').first()).toBeVisible();
    await expect(
      stage.getByRole('button', { name: 'Yes, build it' })
    ).toHaveCount(0);
  });
});
