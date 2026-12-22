import {
  type Review,
  type ReviewFile,
  type ReviewIndex,
  type ReviewOwn,
  reviewFileSchema,
  reviewIndexSchema,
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

/** What an index took out of the file: the stale list, obsolete findings, suggestions off the index */
export interface ReviewDropped {
  stale: number;
  obsolete: number;
  suggestions: number;
}

export type ReviewCheck =
  | { ok: true; row: ReviewRow; dropped: ReviewDropped | null }
  | { ok: false; message: string };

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

/** The index from its file's text, or why it can't be used: the check then runs without it */
export const toIndex = (
  text: string
): { ok: true; index: ReviewIndex } | { ok: false; message: string } => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      message: (error instanceof Error ? error.message : String(error)).split(
        '\n'
      )[0] as string
    };
  }
  const parsed = reviewIndexSchema.safeParse(json);
  if (parsed.success) return { ok: true, index: parsed.data };
  const issue = parsed.error.issues[0];
  return {
    ok: false,
    message: `${issue?.path.join('.') || '(root)'}: ${issue?.message ?? 'invalid index'}`
  };
};

/** With a stored sweep the stale list and obsolete findings go, and suggestions keep to its index */
const applyIndex = (
  file: ReviewFile,
  index: ReviewIndex
): { file: ReviewFile; dropped: ReviewDropped } => {
  const ranked = new Set(index.tickets.map((t) => t.ticket));
  const findings = file.findings.filter((f) => f.kind !== 'obsolete');
  const suggestions = file.suggestions.filter((s) => ranked.has(s.ticket));
  return {
    file: { ...file, findings, stale: [], suggestions },
    dropped: {
      stale: file.stale.length,
      obsolete: file.findings.length - findings.length,
      suggestions: file.suggestions.length - suggestions.length
    }
  };
};

/**
 * Parses a review file's text into a row, or says what is wrong in one line. With an index the
 * review drops what the sweep now covers; without one it is stored as written.
 */
export const checkReview = (
  text: string,
  extra: {
    host: string;
    cost?: number;
    model?: string;
    own?: string;
    index?: ReviewIndex;
  }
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
  const kept = extra.index ? applyIndex(parsed.data, extra.index) : null;
  return {
    ok: true,
    dropped: kept?.dropped ?? null,
    row: {
      host: extra.host,
      ...toReview(kept?.file ?? parsed.data),
      // Left out when null, so a row still stores before the migration adds the column
      ...(own === null ? {} : { own }),
      cost: extra.cost ?? null,
      model: extra.model ?? null
    }
  };
};
