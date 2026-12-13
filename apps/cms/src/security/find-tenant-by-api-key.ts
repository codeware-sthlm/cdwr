import type { Tenant } from '@codeware/shared/util/payload-types';
import type { Payload, PayloadRequest } from 'payload';

import { apiKeyIndexWhere } from './api-key-index';

/**
 * Resolves a tenant from its API key through the HMAC index, the same lookup
 * Payload's API-key strategy uses.
 *
 * Access control calls this per collection per operation, which made a single
 * admin render resolve the same tenant hundreds of times. The identity is
 * pinned by the deployment's API key, so it only needs re-reading often enough
 * to pick up an edited tenant doc.
 */
const CACHE_TTL_MS = 10_000;

type Entry = {
  at: number;
  /** Orders lookups that start within the same millisecond */
  seq: number;
  promise: Promise<Tenant | undefined>;
  settled: boolean;
};

const cache = new Map<string, Entry>();
let lookups = 0;

/**
 * Pass `req` when the caller holds a transaction, such as a login hook: a cold
 * lookup then runs on the request's own client instead of waiting for a second
 * one from the pool, which starves it under load. Only from a transaction that
 * doesn't write the tenant, since what it reads is shared with every request.
 */
export const findTenantByApiKey = (
  payload: Payload,
  apiKey: string,
  req?: PayloadRequest
): Promise<Tenant | undefined> => {
  const cached = cache.get(apiKey);
  // A caller holding a client never waits on a lookup still waiting for one
  if (
    cached &&
    Date.now() - cached.at < CACHE_TTL_MS &&
    (cached.settled || !req)
  ) {
    return cached.promise;
  }

  const at = Date.now();
  const seq = ++lookups;
  const query = payload
    .find({
      collection: 'tenants',
      overrideAccess: true,
      pagination: false,
      limit: 1,
      where: apiKeyIndexWhere(payload.secret, apiKey),
      // Callers only need `id`, so skip relationship population on what is an
      // access-control hot path
      depth: 0,
      // The local API writes to the request it is given; a copy keeps the
      // transaction without touching the caller's
      req: req && { ...req, query: { ...req.query } }
    })
    .then(({ docs }) => docs[0]);

  if (req) {
    // Only the settled tenant is shared: another request must never await a
    // query bound to this request's transaction
    return query.then((tenant) => {
      const current = cache.get(apiKey);
      if (!current || current.seq < seq) {
        cache.set(apiKey, {
          at,
          seq,
          promise: Promise.resolve(tenant),
          settled: true
        });
      }
      return tenant;
    });
  }

  const entry: Entry = {
    at,
    seq,
    settled: false,
    promise: query.then(
      (tenant) => {
        entry.settled = true;
        return tenant;
      },
      (error) => {
        // Never cache a failed lookup — the next call should retry
        if (cache.get(apiKey) === entry) {
          cache.delete(apiKey);
        }
        throw error;
      }
    )
  };

  cache.set(apiKey, entry);
  return entry.promise;
};
