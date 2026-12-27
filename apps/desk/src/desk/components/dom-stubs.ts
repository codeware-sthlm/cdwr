import { vi } from 'vitest';

import { PHONE, PHONE_MAX_WIDTH, TOUCH } from '../device';

/**
 * What jsdom lacks and the shell reads: matchMedia (the desk's phone width, which matches when `width` is within it,
 * and a touch screen, with `touch`, which follows `phone`), ResizeObserver, scrollIntoView and pointer capture
 * (the command list and the ⋯ menus). `width` is the window's, 390 for a `phone` and 1280 otherwise: 700 is a
 * tablet, under the sidebar's 768px mobile break without matching PHONE
 */
export const stubDom = (
  phone = false,
  {
    width = phone ? 390 : 1280,
    touch = phone
  }: { width?: number; touch?: boolean } = {}
): void => {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches:
          (width <= PHONE_MAX_WIDTH && query === PHONE) ||
          (touch && query === TOUCH),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined
      }) as unknown as MediaQueryList
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      unobserve = () => undefined;
      disconnect = () => undefined;
    }
  );
  Element.prototype.scrollIntoView = () => undefined;
  // Radix's menus capture the pointer
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.releasePointerCapture = () => undefined;
  window.innerWidth = width;
};
