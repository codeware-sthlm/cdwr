import {
  type Review,
  type ReviewOwn,
  reviewFileSchema,
  reviewOwnSchema,
  toReview
} from '@codeware/shared/util/agent-review';

import { SECRET_PATTERNS, findSecret, longRun } from './secret-text';

/** The reviews table row the desk reads; `id` and `at` are the database's */
export interface ReviewRow extends Review {
  host: string;
  /** What the queue did on its own since the review before; absent when it was not read */
  own?: ReviewOwn;
  cost: number | null;
  model: string | null;
}

export type ReviewCheck =
  { ok: true; row: ReviewRow } | { ok: false; message: string };

/**
 * Own items name files, tags and commit shas, which are public: the long-run check reads each path
 * segment with any full sha taken out, so only a real token is withheld
 */
const ownLooksSecret = (text: string): boolean =>
  SECRET_PATTERNS.some((pattern) => pattern.test(text)) ||
  text
    .replace(/\b[0-9a-f]{40}\b/g, ' ')
    .split('/')
    .some(longRun);

export const WITHHELD = '(withheld: secret-like text)';

/**
 * The own list from its file's text: null when there is none or it does not parse, since the
 * review itself still stands. A secret-like field is withheld, never the review.
 */
export const toOwn = (text: string | undefined): ReviewOwn | null => {
  if (text === undefined) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = reviewOwnSchema.safeParse(json);
  if (!parsed.success) return null;
  const withhold = (value: string | null) =>
    value !== null && ownLooksSecret(value) ? WITHHELD : value;
  return {
    ...parsed.data,
    items: parsed.data.items.map((item) => ({
      ...item,
      title: withhold(item.title),
      target: withhold(item.target),
      reason: withhold(item.reason)
    }))
  };
};

/** Parses a review file's text into a row, or says what is wrong in one line */
export const checkReview = (
  text: string,
  extra: { host: string; cost?: number; model?: string; own?: string }
): ReviewCheck => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      message:
        `failed: not JSON: ${error instanceof Error ? error.message : String(error)}`.split(
          '\n'
        )[0] as string
    };
  }
  const parsed = reviewFileSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    // zod 4 words a missing field as a type mismatch; the line keeps saying "Required"
    const absent =
      issue?.code === 'invalid_type' &&
      issue.path.reduce<unknown>(
        (value, key) =>
          typeof value === 'object' && value !== null
            ? (value as Record<PropertyKey, unknown>)[key]
            : undefined,
        json
      ) === undefined;
    return {
      ok: false,
      message: `failed: ${issue?.path.join('.') || '(root)'}: ${absent ? 'Required' : (issue?.message ?? 'invalid')}`
    };
  }
  // The reviews table is readable with the desk's public key, so nothing secret may reach it
  const secret = findSecret(parsed.data);
  if (secret !== null) {
    return { ok: false, message: `failed: secret-like text in ${secret}` };
  }
  const own = toOwn(extra.own);
  return {
    ok: true,
    row: {
      host: extra.host,
      ...toReview(parsed.data),
      // Left out when null, so a row still stores before the migration adds the column
      ...(own === null ? {} : { own }),
      cost: extra.cost ?? null,
      model: extra.model ?? null
    }
  };
};
