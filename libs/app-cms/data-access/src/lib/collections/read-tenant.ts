import type { Tenant } from '@codeware/shared/util/payload-types';
import type { PayloadRequest } from 'payload';

declare module 'payload' {
  interface RequestContext {
    /** Tenant reads of this request by `readTenant`, keyed by id and access */
    tenantReads?: Map<string, Promise<Tenant | null>>;
  }
}

type ReadTenantOptions = {
  /** Required, since Payload's own default (`true`) skips access control */
  overrideAccess: boolean;
};

/**
 * Read a tenant by id at depth 0, once per request.
 *
 * The read is kept on `req.context`, so every caller in the same request
 * shares one query per tenant and access mode, whatever fields it selects.
 * A rejected read is dropped, so a later caller tries again, and a write to
 * the tenant drops its reads through `forgetTenantReads`.
 *
 * With `overrideAccess: false` the read runs as `req.user`.
 *
 * @returns The tenant, narrowed to `select` and its id when given, or null
 * when it isn't found or the user can't read it
 */
export async function readTenant(
  req: PayloadRequest,
  id: number | string,
  options: ReadTenantOptions
): Promise<Tenant | null>;
export async function readTenant<K extends keyof Tenant>(
  req: PayloadRequest,
  id: number | string,
  options: ReadTenantOptions & { select: Record<K, true> }
): Promise<Pick<Tenant, K | 'id'> | null>;
export async function readTenant(
  req: PayloadRequest,
  id: number | string,
  options: ReadTenantOptions & { select?: Partial<Record<keyof Tenant, true>> }
): Promise<Partial<Tenant> | null> {
  const { overrideAccess, select } = options;
  const tenant = await cachedRead(req, id, overrideAccess);

  if (!tenant || !select) {
    return tenant;
  }
  return Object.fromEntries(
    Object.entries(tenant).filter(([key]) => key === 'id' || key in select)
  );
}

/**
 * Drop the request's cached reads of a tenant, in every access mode, so a
 * read after a write sees the new row.
 */
export function forgetTenantReads(
  req: PayloadRequest,
  id: number | string
): void {
  const reads = req.context?.tenantReads;
  for (const key of reads?.keys() ?? []) {
    if (key.startsWith(`${id}:`)) {
      reads?.delete(key);
    }
  }
}

function cachedRead(
  req: PayloadRequest,
  id: number | string,
  overrideAccess: boolean
): Promise<Tenant | null> {
  const reader = req.user ? `${req.user.collection}:${req.user.id}` : 'anon';
  const key = `${id}:${overrideAccess ? 'all' : reader}`;

  // `context` is typed as required but a hand-built request may lack it,
  // and skipping the cache is harmless
  const reads = req.context
    ? (req.context.tenantReads ??= new Map())
    : undefined;

  const cached = reads?.get(key);
  if (cached) {
    return cached;
  }

  const read = req.payload
    .findByID({
      collection: 'tenants',
      id,
      depth: 0,
      disableErrors: true,
      overrideAccess,
      ...(overrideAccess ? {} : { user: req.user }),
      req
    })
    .catch((error: unknown) => {
      // Never leave a rejected read cached for the rest of the request, but
      // keep a newer read that replaced it after `forgetTenantReads`
      if (reads?.get(key) === read) {
        reads.delete(key);
      }
      throw error;
    });

  reads?.set(key, read);
  return read;
}
