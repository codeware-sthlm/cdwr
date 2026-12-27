// Web APIs only, so the same file runs in Deno on Supabase and under vitest

/** SUPABASE_SECRET_KEYS (a JSON object of name to key the platform injects) as its non-empty string entries; empty when unset or not a JSON object */
const namedKeys = (
  env: (name: string) => string | undefined
): [name: string, key: string][] => {
  const raw = env('SUPABASE_SECRET_KEYS');
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      return [];
    return Object.entries(parsed).flatMap(([name, key]): [string, string][] =>
      typeof key === 'string' && key ? [[name, key]] : []
    );
  } catch {
    return [];
  }
};

/**
 * The key a function calls its own project's REST API with: the `default` entry of
 * SUPABASE_SECRET_KEYS, else the legacy SUPABASE_SERVICE_ROLE_KEY. Invalid JSON or a missing entry
 * falls back.
 */
export const serviceKey = (
  env: (name: string) => string | undefined
): string | undefined =>
  namedKeys(env).find(([name]) => name === 'default')?.[1] ??
  (env('SUPABASE_SERVICE_ROLE_KEY') || undefined);

/**
 * The agent host's own secret key, as `cdwr agent rotate supabase --host agent-host` names it: the
 * host and the minute (`agent_host_20261121_2240`). Only that host holds a named key; another host
 * that gets one is added here by name
 */
const HOST_KEY = /^agent_host_\d{8}_\d{4}$/;

/**
 * The secret keys a host may prove itself with: the `default` entry and every host key of
 * SUPABASE_SECRET_KEYS, plus the legacy SUPABASE_SERVICE_ROLE_KEY when set. A key made for any
 * other integration is left out.
 */
export const hostKeys = (
  env: (name: string) => string | undefined
): string[] => {
  const keys = namedKeys(env)
    .filter(([name]) => name === 'default' || HOST_KEY.test(name))
    .map(([, key]) => key);
  const legacy = env('SUPABASE_SERVICE_ROLE_KEY');
  return legacy ? [...keys, legacy] : keys;
};

/**
 * Auth headers for a REST call. A new `sb_secret_` key is not a JWT and must never be sent as a
 * Bearer token; only a legacy JWT key (`eyJ…`) is also sent as one.
 */
export const keyHeaders = (key: string): Record<string, string> =>
  key.startsWith('eyJ')
    ? { apikey: key, Authorization: `Bearer ${key}` }
    : { apikey: key };
