import {
  PREVIEW_TOKEN_HEADER,
  previewTokenIn
} from '@codeware/app-headless/util/routing';
import { createMiddleware } from '@tanstack/react-start';

/** Carries the preview token of the open page on every server function call */
export const previewHeaderMiddleware = createMiddleware({
  type: 'function'
}).client(({ next }) => {
  const token =
    typeof window === 'undefined'
      ? null
      : previewTokenIn(window.location.search);

  return token ? next({ headers: { [PREVIEW_TOKEN_HEADER]: token } }) : next();
});
