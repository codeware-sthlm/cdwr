import { createHmac, timingSafeEqual } from 'crypto';

import { z } from 'zod';

/**
 * The label the preview key is derived under, so a preview token can never
 * pass for a request signature or the other way around.
 */
const LABEL = 'cdwr-preview';

const PreviewTokenPayloadSchema = z.object({
  tenant: z.string().min(1),
  collection: z.string().min(1),
  id: z.string().min(1),
  locale: z.string().min(1),
  origin: z.string().min(1),
  exp: z.number().int()
});

/**
 * What a preview token grants: one document of one tenant, in one locale,
 * opened from one admin origin, until `exp` (epoch milliseconds).
 */
export type PreviewTokenPayload = z.infer<typeof PreviewTokenPayloadSchema>;

const deriveKey = (secret: string): Buffer =>
  createHmac('sha256', secret).update(LABEL).digest();

const sign = (body: string, secret: string): Buffer =>
  createHmac('sha256', deriveKey(secret)).update(body).digest();

/**
 * Creates a preview token for one document.
 *
 * The token is `<base64url JSON payload>.<base64url HMAC>`, signed with a key
 * derived from the secret under the `cdwr-preview` label.
 *
 * @param args.payload - The document the token covers
 * @param args.secret - The active signature secret
 * @param args.ttl - Milliseconds before the token expires, default 1 hour
 * @param args.now - The current time, for tests
 */
export const createPreviewToken = ({
  payload,
  secret,
  ttl = 3_600_000,
  now = Date.now()
}: {
  payload: Omit<PreviewTokenPayload, 'exp'>;
  secret: string;
  ttl?: number;
  now?: number;
}): string => {
  if (!secret) {
    throw new Error('No preview token secret provided');
  }

  const body = Buffer.from(
    JSON.stringify({ ...payload, exp: now + ttl })
  ).toString('base64url');

  return `${body}.${sign(body, secret).toString('base64url')}`;
};

type VerifyResponse =
  | { success: true; payload: PreviewTokenPayload; error?: undefined }
  | { success: false; payload?: undefined; error: string };

/**
 * Verifies a preview token and returns what it grants.
 *
 * @param args.token - The token from the preview url
 * @param args.secret - The signature secrets; any of them may match during a rollover
 * @param args.now - The current time, for tests
 */
export const verifyPreviewToken = ({
  token,
  secret,
  now = Date.now()
}: {
  token: string | null | undefined;
  secret: string | Array<string>;
  now?: number;
}): VerifyResponse => {
  if (!token) {
    return { success: false, error: 'No preview token' };
  }

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { success: false, error: 'Malformed preview token' };
  }
  const [body, signature] = parts;

  const secrets = (Array.isArray(secret) ? secret : [secret]).filter(Boolean);
  if (!secrets.length) {
    return { success: false, error: 'No preview token secret provided' };
  }

  const given = Buffer.from(signature, 'base64url');
  const isValid = secrets.some((secret) => {
    const expected = sign(body, secret);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });

  if (!isValid) {
    return { success: false, error: 'Invalid preview token signature' };
  }

  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return { success: false, error: 'Malformed preview token payload' };
  }

  const parsed = PreviewTokenPayloadSchema.safeParse(json);
  if (!parsed.success) {
    return { success: false, error: 'Malformed preview token payload' };
  }

  if (parsed.data.exp <= now) {
    return {
      success: false,
      error: `Preview token expired ${new Date(parsed.data.exp).toISOString()}`
    };
  }

  return { success: true, payload: parsed.data };
};
