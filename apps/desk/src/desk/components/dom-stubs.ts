import { vi } from 'vitest';

import { PHONE, TOUCH } from '../device';

/**
 * What jsdom lacks and the shell reads: matchMedia (the desk's phone width, which matches only with `phone`, and a touch screen, with `touch`, which follows `phone`),
 * ResizeObserver, scrollIntoView and pointer capture (the command list and the ⋯ menus)
 */
export const stubDom = (phone = false, touch = phone): void => {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: (phone && query === PHONE) || (touch && query === TOUCH),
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
  window.innerWidth = phone ? 390 : 1280;
};
