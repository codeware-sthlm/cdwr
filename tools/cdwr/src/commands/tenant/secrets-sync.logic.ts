import { DEPLOY_OWNED_SECRETS } from '@codeware/shared/feature/tenancy';

import { flyErrorOf } from './gate.logic';

/**
 * What sync does with one name on one app. Never a value: the plan is printed
 * and goes into `--json`.
 *
 * - `added`: in the folder, not on Fly
 * - `set`: in the folder and on Fly; pushed again, since Fly's digest is keyed
 *   and can't tell whether the value differs
 * - `remove`: on Fly, not in the folder, and `--prune` is given
 * - `prune-skipped`: on Fly, not in the folder, kept without `--prune`
 * - `needs a deploy`: an `env=true` key whose live value differs; a restart can't change it
 */
export type SyncKind =
  'added' | 'set' | 'remove' | 'prune-skipped' | 'needs a deploy';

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
  /** The names `fly secrets list` prints */
  names: string[];
  /** The live config's `[env]`; undefined when it could not be read */
  env?: Record<string, string>;
}

export interface AppSync {
  tenant: string;
  app: string;
  flyApp: string;
  entries: SyncEntry[];
}

const SETS: ReadonlyArray<SyncKind> = ['added', 'set'];

/**
 * Compare one app's folder with the names Fly holds. Every folder secret is
 * pushed: Fly's digest is a keyed change hint, so nothing here can tell
 * whether a live value differs, and the machines restart once whatever is set.
 * With `names` only those are listed and nothing is pruned.
 */
export function planSync(
  source: Pick<SyncSource, 'secrets' | 'env'>,
  live: SyncLive,
  { prune, names }: { prune: boolean; names?: string[] }
): SyncEntry[] {
  const entries: SyncEntry[] = [];
  const onFly = new Set(live.names);

  for (const name of Object.keys(source.secrets)) {
    // The deploy refuses to blank a secret, and so does sync
    if (source.secrets[name] === '') continue;
    entries.push({ name, kind: onFly.has(name) ? 'set' : 'added' });
  }

  if (live.env) {
    for (const [name, value] of Object.entries(source.env)) {
      if (live.env[name] !== value) {
        entries.push({ name, kind: 'needs a deploy' });
      }
    }
  }

  if (names) {
    return entries
      .filter(({ name }) => names.includes(name))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  for (const name of live.names) {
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

/**
 * The names that no source holds as a secret with a value or as an env key, in
 * the order given: sync never pushes a blank secret
 */
export const unknownNames = (
  names: string[],
  sources: Array<Pick<SyncSource, 'secrets' | 'env'>>
): string[] =>
  names.filter(
    (name) =>
      !sources.some(
        ({ secrets, env }) =>
          (Object.hasOwn(secrets, name) && secrets[name] !== '') ||
          Object.hasOwn(env, name)
      )
  );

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

/** One plan line per app: its name, whether it restarts, and each entry's kind */
export function describeApp({ flyApp, entries }: AppSync): string {
  if (entries.length === 0) return `${flyApp}: nothing to push`;
  const list = entries.map(({ name, kind }) => `${name} ${kind}`).join(', ');
  return writes(entries)
    ? `${flyApp}: push and restart once: ${list}`
    : `${flyApp}: ${list}`;
}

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
