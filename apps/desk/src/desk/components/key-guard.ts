/** Whether a key belongs to the page: never one in a field, or on a tab strip, a menu or a dialog, which keep their own keys */
export const keyForPage = (target: EventTarget | null): boolean =>
  !(
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
      target.closest('[role="tablist"], [role="menu"], [role="dialog"]'))
  );
