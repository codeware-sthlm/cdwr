import { isSecondFactorPending } from '@codeware/app-cms/util/access';
import { getUserTenantIDs, isUser } from '@codeware/app-cms/util/misc';
import type { Tenant } from '@codeware/shared/util/payload-types';
import { headers } from 'next/headers';
import { type SanitizedConfig, getPayload } from 'payload';

import { getTenantContext } from './get-tenant-context';
import { AuthenticatedPayload } from './payload-runtime.types';

/**
 * A request-scoped view of the shared Payload instance.
 *
 * `getPayload` hands back a process-wide singleton, so writing the identity
 * onto it lets one request read another's — and now that the identity can be a
 * signed-in *member*, a concurrent anonymous request would be served their
 * gated content. It also collides within a single request: on `/login` the
 * layout resolves with `asVisitor` and the page without it.
 *
 * The prototype-linked view shadows the three properties while delegating
 * everything else, the same way `mapToRuntime` does.
 */
const asRuntime = (
  payload: Awaited<ReturnType<typeof getPayload>>,
  identity: {
    authenticatedUser: AuthenticatedPayload['authenticatedUser'];
    tenant: Tenant | null;
    asVisitor: boolean;
  }
): AuthenticatedPayload => Object.assign(Object.create(payload), identity);

/**
 * The headers a site render reads the visitor's session with.
 *
 * With a CSRF allowlist (`CSRF_URLS`, and the domains adoption adds at boot),
 * Payload drops the session cookie from a request without `Origin` unless
 * `Sec-Fetch-Site` is same-origin, same-site or none. A member who clicks a
 * link from webmail or a search result arrives cross-site, so they would read
 * the page as a stranger until they reload.
 *
 * A top-level navigation with user activation (`Sec-Fetch-User: ?1`, which a
 * script navigates without unless the user just clicked or pressed a key)
 * reads the session as same-origin. It changes
 * nothing, and the other site cannot read the response. An iframe is
 * excluded, so a framed page never renders as the member, and a request with
 * an `Origin` (every POST) keeps Payload's own check. That safety rests on
 * the cookie staying `SameSite=Lax`, which withholds it from a cross-site
 * POST; `headers()` does not say the method.
 *
 * Use it only for a read whose result is rendered, never on a write path.
 * The `asVisitor` callers include route handlers (docs search, images), so a
 * cross-site navigation to one of those also answers as the member.
 */
export const sessionHeaders = (request: Headers): Headers => {
  const crossSiteNavigation =
    request.get('Sec-Fetch-Mode') === 'navigate' &&
    request.get('Sec-Fetch-Dest') === 'document' &&
    request.get('Sec-Fetch-Site') === 'cross-site' &&
    request.get('Sec-Fetch-User') === '?1' &&
    !request.has('Origin');

  if (!crossSiteNavigation) {
    return request;
  }

  const headers = new Headers(request);
  headers.set('Sec-Fetch-Site', 'same-origin');
  return headers;
};

export type AuthenticatedPayloadOptions = {
  /**
   * Authenticate as the signed-in visitor when they are a member of this
   * tenant, so access control can resolve gated content against their
   * membership.
   *
   * Off by default, which keeps the tenant api key — the identity every write
   * path and its hooks are built around. Turn it on for the **site render**
   * path only. Forgetting it hides gated content; turning it on for a write
   * path breaks the write.
   *
   * @default false
   */
  asVisitor?: boolean;
};

/**
 * Get an authenticated Payload instance for the current request.
 *
 * This function is designed for use on site/front-end pages only.
 * Admin pages are handled by Payload's built-in UI and do not use this function.
 *
 * Authentication strategy, in tenant mode:
 * - With `asVisitor`, a signed-in **member of this tenant** authenticates as
 *   themselves, so access control can resolve gated content against their
 *   membership.
 * - Everyone else — no session, a session belonging to another workspace, or
 *   any caller that did not ask — gets the tenant API key, exactly as before.
 *   An anonymous request is therefore unchanged.
 *
 * Outside tenant mode the built-in session authentication applies (if a session
 * cookie is present, e.g. from logging in to the admin UI).
 *
 * `authenticatedUser` is the identity access control runs as. `tenant` is the
 * tenant being served, which is **not** derivable from the identity once a
 * member can be that identity — read it for configuration, theme and locale.
 *
 * @returns Authenticated Payload instance with user and tenant context
 */
export async function getAuthenticatedPayload(
  payloadConfig: SanitizedConfig,
  { asVisitor = false }: AuthenticatedPayloadOptions = {}
): Promise<AuthenticatedPayload> {
  const payload = await getPayload({ config: payloadConfig });
  const headersList = await headers();

  // Check if we have tenant context for API key authentication
  const tenantContext = await getTenantContext();

  if (tenantContext) {
    // Use tenant API key authentication
    // This ensures content is scoped to the correct tenant
    const authHeaders = new Headers();
    authHeaders.set(
      'Authorization',
      `tenants API-Key ${tenantContext.tenantApiKey}`
    );

    const tenantResult = await payload.auth({ headers: authHeaders });

    if (tenantResult.user) {
      // The api key authenticates as the tenant document itself, so the tenant
      // being served is already in hand — no second lookup needed.
      const tenant = tenantResult.user as unknown as Tenant;

      if (asVisitor) {
        const sessionUser = (
          await payload.auth({ headers: sessionHeaders(headersList) })
        ).user;

        // Any member of *this* workspace takes over the identity, editors
        // included — a board member who also edits still reads the member
        // area. A member of another workspace is no different from a stranger.
        //
        // An editor identity carries no `_status` filter in access control, so
        // `asVisitor` on the runtime is what keeps drafts off the public site.
        //
        // A member who still owes the TOTP code reads as a visitor until they
        // enter it; as themselves, access control would refuse them everything.
        if (
          sessionUser &&
          isUser(sessionUser) &&
          !isSecondFactorPending(sessionUser) &&
          getUserTenantIDs(sessionUser).includes(tenant.id)
        ) {
          return asRuntime(payload, {
            authenticatedUser: sessionUser,
            tenant,
            asVisitor
          });
        }
      }

      return asRuntime(payload, {
        authenticatedUser: tenantResult.user,
        tenant,
        asVisitor
      });
    }
  }

  // Fallback to admin session (host mode or unauthenticated)
  const authResult = await payload.auth({
    headers: asVisitor ? sessionHeaders(headersList) : headersList
  });
  return asRuntime(payload, {
    authenticatedUser: authResult.user,
    tenant: null,
    asVisitor
  });
}
