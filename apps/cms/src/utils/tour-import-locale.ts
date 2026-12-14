import { workspaceLocale } from '@codeware/app-cms/feature/seed';
import type { Payload, PayloadRequest, TypedLocale, TypedUser } from 'payload';

type Reader = {
  payload: Payload;
  user: TypedUser | null | undefined;
  /** Present in an endpoint; a server component has none */
  req?: PayloadRequest;
};

/** The platform has a handful of kinds, so one page holds them all */
const PLACE_KIND_LIMIT = 100;

/** The kinds a place can have, by name. Platform-wide, so not scoped to a workspace */
export async function readPlaceKinds({
  payload,
  user,
  req
}: Reader): Promise<Map<string, number>> {
  const { docs } = await payload.find({
    collection: 'platform-labels',
    where: { type: { equals: 'place-kind' } },
    sort: 'name',
    depth: 0,
    limit: PLACE_KIND_LIMIT,
    overrideAccess: false,
    user,
    req
  });

  return new Map(docs.map((label) => [label.name, label.id]));
}

/**
 * The locale an imported tour is written in: the workspace's default, as the
 * seed does, falling back on what the workspace supports.
 */
export async function readWorkspaceLocale(
  reader: Reader,
  tenantId: number
): Promise<TypedLocale> {
  const { payload, user, req } = reader;
  const [{ docs }, tenant] = await Promise.all([
    payload.find({
      collection: 'site-settings',
      where: { tenant: { equals: tenantId } },
      depth: 0,
      limit: 1,
      overrideAccess: false,
      user,
      req
    }),
    payload.findByID({
      collection: 'tenants',
      id: tenantId,
      depth: 0,
      select: { supportedLocales: true },
      overrideAccess: false,
      user,
      disableErrors: true,
      req
    })
  ]);

  return workspaceLocale(
    docs[0]?.general?.defaultLocale,
    tenant?.supportedLocales
  );
}
