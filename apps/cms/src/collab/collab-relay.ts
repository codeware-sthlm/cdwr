import { getEnv } from '@codeware/app-cms/feature/env-loader';
import pg from 'pg';

import { type Relay, createRelay } from './relay';

const RELAY = Symbol.for('cdwr.collab.relay');

/**
 * The process's one collab relay, on a Postgres connection of its own beside
 * Payload's pool.
 *
 * A transaction pooler can't hold a `LISTEN`, so the direct url wins when it
 * exists, the same rule the migrations follow. Kept on `globalThis`, so a dev
 * hot reload reuses it instead of opening another connection.
 */
export const collabRelay = (): Relay => {
  const store = globalThis as typeof globalThis & { [RELAY]?: Relay };
  store[RELAY] ??= createRelay(() => {
    const env = getEnv();
    return new pg.Client({
      connectionString: env.DIRECT_DATABASE_URL ?? env.DATABASE_URL,
      application_name: 'cdwr-collab',
      connectionTimeoutMillis: 10_000,
      // The connection idles between messages; see the pool's settings
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000
    });
  });
  return store[RELAY];
};
