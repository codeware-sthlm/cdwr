import { vi } from 'vitest';

import { PHONE, PHONE_MAX_WIDTH, TOUCH } from '../device';

/** A speech recognition the tests drive: the page starts it, the test says what it heard */
export class FakeRecognition {
  /** Every one the page made, in order; reset by each `stubDom` */
  static instances: FakeRecognition[] = [];
  /** Whether `stop` fires `onend`; false models iOS WebKit, which may never end after a stop. Reset by each `stubDom` */
  static endsOnStop = true;
  lang = '';
  interimResults = false;
  continuous = true;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn(() => {
    if (FakeRecognition.endsOnStop) this.onend?.();
  });
  abort = vi.fn();

  constructor() {
    FakeRecognition.instances.push(this);
  }

  /** What it heard: words, each final or still interim */
  hear(...heard: { said: string; final: boolean }[]): void {
    this.onresult?.({
      resultIndex: 0,
      results: heard.map(({ said, final }) => ({
        isFinal: final,
        0: { transcript: said }
      }))
    });
  }

  /** It fails with a Web Speech error code */
  fail(error: string): void {
    this.onerror?.({ error });
    this.onend?.();
  }
}

/**
 * What jsdom lacks and the shell reads: matchMedia (the desk's phone width, which matches when `width` is within it,
 * and a touch screen, with `touch`, which follows `phone`), ResizeObserver, scrollIntoView and pointer capture
 * (the command list and the ⋯ menus). `width` is the window's, 390 for a `phone` and 1280 otherwise: 700 is a
 * tablet, under the sidebar's 768px mobile break without matching PHONE. `speech` gives the window a
 * SpeechRecognition, a `FakeRecognition`; without it the window has none
 */
export const stubDom = (
  phone = false,
  {
    width = phone ? 390 : 1280,
    touch = phone,
    speech = false
  }: { width?: number; touch?: boolean; speech?: boolean } = {}
): void => {
  FakeRecognition.instances = [];
  FakeRecognition.endsOnStop = true;
  if (speech) vi.stubGlobal('SpeechRecognition', FakeRecognition);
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
