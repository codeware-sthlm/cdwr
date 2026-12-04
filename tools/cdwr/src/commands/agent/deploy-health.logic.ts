import {
  type HealthInput,
  type MachineInput,
  type Reading
} from './platform.logic';

/** Pause between the two probes of an app that failed the first */
export const PROBE_GAP_MS = 60_000;

const HEX = /^[0-9a-f]{7,40}$/;

/** A machine may carry the full sha or a short one: one must start with the other */
export const runsSha = (
  machineSha: string | undefined,
  sha: string
): boolean => {
  if (!machineSha) return false;
  const a = machineSha.toLowerCase();
  const b = sha.toLowerCase();
  if (!HEX.test(a) || !HEX.test(b)) return false;
  return a.startsWith(b) || b.startsWith(a);
};

export type AppsOnSha =
  | { ok: true; apps: string[]; unread?: string[] }
  | { ok: false; reason: string };

/** The machines that speak for an app: the started ones, or all of them when it scaled to zero */
const serving = (machines: MachineInput[]): MachineInput[] => {
  const started = machines.filter((m) => m.state === 'started');
  return started.length > 0 ? started : machines;
};

/** The apps with a machine on the sha; a partial read decides nothing */
export const appsOnSha = (
  apps: { name: string; machines: Reading<MachineInput[]> }[],
  sha: string
): AppsOnSha => {
  const unread = apps.filter((app) => !app.machines.ok).map((a) => a.name);
  const on = apps
    .filter(
      (app) =>
        app.machines.ok &&
        serving(app.machines.value).some((m) =>
          runsSha(m.config?.env?.['GIT_SHA'], sha)
        )
    )
    .map((app) => app.name);
  // An unreadable app the commit never reached doesn't stop the apps it did; with none found,
  // an unreadable one may be on it, so nothing is decided
  if (on.length === 0 && unread.length > 0) {
    return {
      ok: false,
      reason: `machines not read: ${unread.join(', ')}`
    };
  }
  return unread.length > 0
    ? { ok: true, apps: on, unread }
    : { ok: true, apps: on };
};

/** Only a 200 is healthy, as in the platform's down rule: `ok` is any 2xx */
export const healthy = (h: HealthInput): boolean => h.ok && h.status === 200;

export type Probed = {
  app: string;
  path: string;
  first: HealthInput;
  second: HealthInput | null;
};

/** Probes every app; the ones that failed get one more probe after the gap */
export async function probeTwice(
  apps: { name: string; path: string }[],
  probe: (app: string, path: string) => Promise<HealthInput>,
  sleep: (ms: number) => Promise<void>,
  gapMs = PROBE_GAP_MS
): Promise<Probed[]> {
  const firsts = await Promise.all(apps.map((a) => probe(a.name, a.path)));
  const results: Probed[] = apps.map((a, i) => ({
    app: a.name,
    path: a.path,
    first: firsts[i] as HealthInput,
    second: null
  }));
  const again = results.filter((r) => !healthy(r.first));
  if (again.length === 0) return results;
  await sleep(gapMs);
  await Promise.all(
    again.map(async (r) => {
      r.second = await probe(r.app, r.path);
    })
  );
  return results;
}

export type HealthResult = {
  check: 'health';
  sha: string;
  state: 'ok' | 'failed' | 'superseded' | 'unread';
  apps: { name: string; ok: boolean; status: number | null; error?: string }[];
  failed: string[];
  reason: string | null;
};

const healthBase = (
  sha: string,
  state: HealthResult['state'],
  reason: string | null
): HealthResult => ({
  check: 'health',
  sha,
  state,
  apps: [],
  failed: [],
  reason
});

export const unreadHealth = (sha: string, reason: string): HealthResult =>
  healthBase(sha, 'unread', reason);

/** What the apps on the sha answered; the last probe made speaks for an app */
export const healthResult = (
  sha: string,
  on: AppsOnSha,
  probed: Probed[]
): HealthResult => {
  if (!on.ok) return unreadHealth(sha, on.reason);
  if (on.apps.length === 0) {
    return healthBase(sha, 'superseded', 'no app runs this commit');
  }
  const apps = probed.map((p) => {
    const last = p.second ?? p.first;
    return {
      name: p.app,
      ok: healthy(last),
      status: last.status,
      ...(last.error ? { error: last.error } : {})
    };
  });
  const failedApps = apps.filter((a) => !a.ok).map((a) => a.name);
  // A failure decides; all passing decides nothing while an unread app may run the sha too
  const unread = on.unread ?? [];
  const state =
    failedApps.length > 0 ? 'failed' : unread.length > 0 ? 'unread' : 'ok';
  return {
    check: 'health',
    sha,
    state,
    apps,
    failed: failedApps,
    reason:
      state === 'unread' ? `machines not read: ${unread.join(', ')}` : null
  };
};

// --- sentry ---

/** The releases (versions) that end in `+<sha7>` */
export const releasesFor = (versions: string[], sha: string): string[] => {
  const suffix = `+${sha.slice(0, 7).toLowerCase()}`;
  return versions.filter((v) => v.toLowerCase().endsWith(suffix));
};

/** Comma separated short ids; empties and anything that is not one are dropped */
export const parseSeen = (text?: string): string[] =>
  (text ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[A-Z0-9][A-Z0-9-]{0,40}$/i.test(s));

export type SentryIssueOut = {
  key: string;
  level: string;
  release: string;
  url: string;
};

export type SentryResult = {
  check: 'sentry';
  sha: string;
  state: 'ok' | 'unread' | 'not configured';
  releases: string[];
  issues: SentryIssueOut[];
  new: SentryIssueOut[];
  reason: string | null;
};

/** Never carries an issue's title; new holds the issues whose key is not in seen */
export const sentryResult = (
  sha: string,
  state: SentryResult['state'],
  parts: {
    releases?: string[];
    issues?: SentryIssueOut[];
    seen?: string[];
    reason?: string | null;
  } = {}
): SentryResult => {
  const issues = parts.issues ?? [];
  return {
    check: 'sentry',
    sha,
    state,
    releases: parts.releases ?? [],
    issues,
    new: issues.filter((i) => !(parts.seen ?? []).includes(i.key)),
    reason: parts.reason ?? null
  };
};
