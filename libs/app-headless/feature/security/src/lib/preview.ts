import type { Env } from '@codeware/app-headless/util/env-schema';
import {
  PREVIEW_PARAM,
  PREVIEW_TOKEN_HEADER,
  type PreviewGrant
} from '@codeware/app-headless/util/routing';
import { verifyPreviewToken } from '@codeware/shared/util/signature';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * The admin origin a token names, fit to go into a header: https, or http on
 * this machine only.
 */
export function adminOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    const secure =
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname));
    return secure ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * The preview grant a request carries, verified.
 *
 * A page request carries the token in `?preview=`, a server function call
 * from the previewed page in the `x-preview-token` header. Anything that does
 * not verify, names another tenant or an unfit origin is no preview at all.
 */
export function readPreview(
  request: Request,
  env: Pick<Env, 'SIGNATURE_SECRET' | 'TENANT_ID' | 'DEBUG'>
): PreviewGrant | null {
  const token =
    new URL(request.url).searchParams.get(PREVIEW_PARAM) ||
    request.headers.get(PREVIEW_TOKEN_HEADER);
  if (!token) {
    return null;
  }

  const result = verifyPreviewToken({ token, secret: env.SIGNATURE_SECRET });
  if (!result.success) {
    if (env.DEBUG) {
      console.log(`[preview] ${result.error}`);
    }
    return null;
  }

  const { tenant, collection, id, locale } = result.payload;
  const origin = adminOrigin(result.payload.origin);
  if (tenant !== env.TENANT_ID || !origin) {
    if (env.DEBUG) {
      console.log(
        `[preview] Token for ${tenant} from an unfit origin or tenant`
      );
    }
    return null;
  }

  return { token, collection, id, locale, origin };
}
