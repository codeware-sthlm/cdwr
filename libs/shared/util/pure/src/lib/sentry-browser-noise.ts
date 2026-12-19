/**
 * Errors from visitors' browser extensions, for the browser `Sentry.init` only.
 * Extensions run in our pages and their rejections reach our global handlers,
 * but we can't fix them. Our own code calls no extension API, so these
 * patterns can't hide one of our errors.
 *
 * `ignoreErrors` matches the message, which catches a rejection with no stack
 * frames (CMS-3M). `denyUrls` matches frame urls, for extension errors that
 * have frames.
 */
export const sentryBrowserIgnoreErrors: RegExp[] = [
  /runtime\.sendMessage/,
  /Extension context invalidated/
];

export const sentryBrowserDenyUrls: RegExp[] = [
  /^chrome-extension:\/\//,
  /^moz-extension:\/\//,
  /^safari-extension:\/\//,
  /^safari-web-extension:\/\//
];
