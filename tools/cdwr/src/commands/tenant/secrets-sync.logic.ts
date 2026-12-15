import { createHash } from 'node:crypto';

import { DEPLOY_OWNED_SECRETS } from '@codeware/shared/feature/tenancy';

import { flyErrorOf } from './gate.logic';

/**
 * What sync does with one name on one app. Never a value: the plan is printed
 * and goes into `--json`.
 *
 * - `added`: in the folder, not on Fly
 * - `changed`: the digest differs, and another name on the app confirmed the digest formula
 * - `changed (unverified)`: the digest differs, and nothing on the app confirmed the formula
 * - `remove`: on Fly, not in the folder, and `--prune` is given
 * - `prune-skipped`: on Fly, not in the folder, kept without `--prune`
 * - `needs a deploy`: an `env=true` key whose live value differs; a restart can't change it
 */
export type SyncKind =
  | 'added'
  | 'changed'
  | 'changed (unverified)'
  | 'remove'
  | 'prune-skipped'
  | 'needs a deploy';

export interface SyncEntry {
  name: string;
  kind: SyncKind;
}

/** One tenant's app as the deploy would ship it */
export interface SyncSource {
  tenant: string;
  app: string;
  flyApp: string;
  /** Deployed as Fly secrets */
  secrets: Record<string, string>;
  /** Deployed as env vars (`env=true` metadata) */
  env: Record<string, string>;
}

/** What the running app holds */
export interface SyncLive {
  /** `fly secrets list`: name to digest */
  digests: Record<string, string>;
  /** The live config's `[env]`; undefined when it could not be read */
  env?: Record<string, string>;
}

export interface AppSync {
  tenant: string;
  app: string;
  flyApp: string;
  entries: SyncEntry[];
}

const sha256Hex = (value: string): string =>
  createHash('sha256').update(value).digest('hex');

/**
 * The digest forms `fly secrets list` is known to print. Fly does not document
 * the formula, so a value matching none of them can't be told apart from a
 * changed one on its own.
 */
const DIGEST_FORMS: ReadonlyArray<(value: string) => string> = [
  (value) => sha256Hex(value),
  (value) => sha256Hex(value).slice(0, 32),
  (value) => sha256Hex(value).slice(0, 16)
];

/** Whether a value has this digest in one of the known forms */
export const digestMatches = (value: string, digest: string): boolean =>
  DIGEST_FORMS.some((form) => form(value) === digest.toLowerCase());

const SETS: ReadonlyArray<SyncKind> = [
  'added',
  'changed',
  'changed (unverified)'
];

/**
 * Compare one app's folder with what Fly holds. Unchanged names are left out.
 * A differing digest counts as `changed` only when another name on the same
 * app matched, which confirms the formula; otherwise it is unverified and set
 * anyway, since the machines restart once whatever is set.
 */
export function planSync(
  source: Pick<SyncSource, 'secrets' | 'env'>,
  live: SyncLive,
  { prune }: { prune: boolean }
): SyncEntry[] {
  const entries: SyncEntry[] = [];
  const shared = Object.keys(source.secrets).filter((name) =>
    Object.hasOwn(live.digests, name)
  );
  const confirmed = shared.some((name) =>
    digestMatches(source.secrets[name] as string, live.digests[name] as string)
  );

  for (const name of Object.keys(source.secrets)) {
    const digest = live.digests[name];
    // The deploy refuses to blank a secret, and so does sync
    if (source.secrets[name] === '') continue;
    if (digest === undefined) {
      entries.push({ name, kind: 'added' });
    } else if (!digestMatches(source.secrets[name] as string, digest)) {
      entries.push({
        name,
        kind: confirmed ? 'changed' : 'changed (unverified)'
      });
    }
  }

  if (live.env) {
    for (const [name, value] of Object.entries(source.env)) {
      if (live.env[name] !== value) {
        entries.push({ name, kind: 'needs a deploy' });
      }
    }
  }

  for (const name of Object.keys(live.digests)) {
    if (
      Object.hasOwn(source.secrets, name) ||
      DEPLOY_OWNED_SECRETS.includes(name)
    ) {
      continue;
    }
    entries.push({ name, kind: prune ? 'remove' : 'prune-skipped' });
  }

  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

/** The secrets to set and the names to unset on one app */
export function applyOf(
  entries: SyncEntry[],
  secrets: Record<string, string>
): { set: Record<string, string>; unset: string[] } {
  return {
    set: Object.fromEntries(
      entries
        .filter(({ kind }) => SETS.includes(kind))
        .map(({ name }) => [name, secrets[name] as string])
    ),
    unset: entries
      .filter(({ kind }) => kind === 'remove')
      .map(({ name }) => name)
  };
}

/** Whether apply has anything to do on the app */
export const writes = (entries: SyncEntry[]): boolean =>
  entries.some(({ kind }) => SETS.includes(kind) || kind === 'remove');

/** One plan line per app: its name and each entry's kind */
export const describeApp = ({ flyApp, entries }: AppSync): string =>
  entries.length
    ? `${flyApp}: ${entries.map(({ name, kind }) => `${name} ${kind}`).join(', ')}`
    : `${flyApp}: unchanged`;

/**
 * A Fly error cut to one line, with every value being set replaced: the CLI's
 * error can echo the `KEY=value` arguments it was given.
 */
export function safeError(error: unknown, values: string[]): string {
  let text = error instanceof Error ? error.message : String(error);
  // fly-node escapes backslashes and spaces in the arguments it prints
  const forms = values.flatMap((value) => [
    value.replace(/\\/g, '\\\\').replace(/ /g, '\\ '),
    value
  ]);
  for (const form of forms) {
    if (form) text = text.split(form).join('…');
  }
  return flyErrorOf(new Error(text));
}

/** The name production asks to be typed: the tenants, sorted and joined */
export const targetName = (tenants: string[]): string =>
  [...new Set(tenants)].sort().join(',');
