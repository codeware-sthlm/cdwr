import {
  createCspNonce,
  secureRequest
} from '@codeware/app-headless/feature/security';
import { createMiddleware } from '@tanstack/react-start';

import { getEnv } from '../env.server';

/**
 * Global request middleware: the site gate, the Content Security Policy and
 * the debug log, in front of every route and server function.
 *
 * The nonce goes to the router through the request context, where
 * `getRouter` picks it up for every script the page renders. A verified live
 * preview goes the same way, for the server functions to read.
 */
export const securityMiddleware = createMiddleware().server(
  ({ request, next }) => {
    const nonce = createCspNonce();

    return secureRequest(request, getEnv(), nonce, async (preview) => {
      const result = await next({ context: { nonce, preview } });
      return result.response;
    });
  }
);
