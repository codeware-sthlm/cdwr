import type { Page } from '@playwright/test';

/** The width from which the header's Toggle Sidebar shows; below it the bottom bar's More opens the sidebar */
const MD = 768;

/** Opens the folded sidebar the way a user does at the window's width */
export const openSidebar = async (page: Page) => {
  const width = page.viewportSize()?.width ?? MD;
  if (width < MD) await page.locator('[data-tab="more"]').click();
  else
    await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
};
