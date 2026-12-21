// Web APIs only, so the same file runs in Deno on Supabase and under vitest
import { sameText } from './hmac.ts';

const encoder = new TextEncoder();

/** The hex SHA-256 of the text */
export const sha256 = async (text: string): Promise<string> =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))),
    (b) => b.toString(16).padStart(2, '0')
  ).join('');

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The device table, or null when the secret is not a `{name: hex}` object */
export const parseTokens = (
  raw: string | undefined
): Record<string, string> | null => {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const entries = Object.entries(parsed);
  if (
    entries.length === 0 ||
    !entries.every(
      ([name, hash]) =>
        name !== '' &&
        typeof hash === 'string' &&
        /^[0-9a-f]{64}$/.test(hash.toLowerCase())
    )
  )
    return null;
  return Object.fromEntries(
    entries.map(([name, hash]) => [name, (hash as string).toLowerCase()])
  );
};

/** The device whose token this is; every entry is compared, so the time taken names none */
export const deviceFor = async (
  tokens: Record<string, string>,
  authorization: string | null
): Promise<string | null> => {
  const match = /^Bearer (.+)$/.exec(authorization?.trim() ?? '');
  if (!match) return null;
  const hash = await sha256(match[1]);
  let device: string | null = null;
  for (const [name, expected] of Object.entries(tokens))
    if (sameText(hash, expected) && device === null) device = name;
  return device;
};
