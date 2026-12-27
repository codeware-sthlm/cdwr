/** The widest window, in px, that is a phone */
export const PHONE_MAX_WIDTH = 600;

/** The desk's phone breakpoint, the same as desk.css; shadcn's `useIsMobile` breaks at 768 px */
export const PHONE = `(max-width: ${PHONE_MAX_WIDTH}px)`;

/** A touch screen as the main pointer, which means a soft keyboard that covers the sheet when a field is focused */
export const TOUCH = '(pointer: coarse)';

/** What the desk is shown on: a phone up to the breakpoint, else the desktop */
export type Device = 'phone' | 'desktop';

/** The device the window is now, by width; the desktop where `matchMedia` is missing */
export const deviceNow = (): Device =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia(PHONE).matches
    ? 'phone'
    : 'desktop';
