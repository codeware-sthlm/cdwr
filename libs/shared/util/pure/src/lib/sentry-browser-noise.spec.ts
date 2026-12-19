import { describe, expect, it } from 'vitest';

import {
  sentryBrowserDenyUrls,
  sentryBrowserIgnoreErrors
} from './sentry-browser-noise';

const ignored = (message: string) =>
  sentryBrowserIgnoreErrors.some((pattern) => pattern.test(message));

const denied = (url: string) =>
  sentryBrowserDenyUrls.some((pattern) => pattern.test(url));

describe('sentryBrowserIgnoreErrors', () => {
  it('matches the extension rejection of CMS-3M', () => {
    expect(
      ignored('Error: Invalid call to runtime.sendMessage(). Tab not found.')
    ).toBe(true);
  });

  it('matches an invalidated extension context', () => {
    expect(ignored('Error: Extension context invalidated.')).toBe(true);
  });

  it('keeps an ordinary error', () => {
    expect(
      ignored("TypeError: Cannot read properties of undefined (reading 'id')")
    ).toBe(false);
  });
});

describe('sentryBrowserDenyUrls', () => {
  it.each([
    'chrome-extension://abcdef/content.js',
    'moz-extension://abcdef/content.js',
    'safari-extension://abcdef/content.js',
    'safari-web-extension://abcdef/content.js'
  ])('matches %s', (url) => {
    expect(denied(url)).toBe(true);
  });

  it('keeps a page url', () => {
    expect(
      denied('https://www.kajstroberg.se/_next/static/chunks/main.js')
    ).toBe(false);
  });
});
