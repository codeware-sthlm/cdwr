import { type Page, expect } from '@playwright/test';

/** The width from which the header's Toggle Sidebar shows; below it the bottom bar's More opens the sidebar */
const MD = 768;

/** The widest window that is a phone, as `PHONE_MAX_WIDTH` in the desk's device.ts; More opens a drawer there, and the sidebar sheet on a tablet */
const PHONE_MAX_WIDTH = 600;

/** The More drawer a phone opens, with the pages and Settings the sidebar holds */
export const moreDrawer = (page: Page) =>
  page.getByRole('dialog', { name: 'More' });

/** Opens what holds Settings and the other pages the way a user does at the window's width: the drawer on a phone, else the sidebar */
export const openSidebar = async (page: Page) => {
  const width = page.viewportSize()?.width ?? MD;
  if (width <= PHONE_MAX_WIDTH) {
    await page.locator('[data-tab="more"]').click();
    await expect(moreDrawer(page)).toBeVisible();
  } else if (width < MD) await page.locator('[data-tab="more"]').click();
  else
    await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
};
