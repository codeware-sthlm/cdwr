import type { GuardAreaRow, GuardHoldRow } from '../../supabase';
import type { CommandArgs } from '../commands';
import type { GuardHold } from '../types';

// What the Guard page shares between its renderer and its actions: the rules the guard commands
// are checked with (the same as the scheduler's and the function's), and the capability set read
// as lines per source. Nothing here touches the DOM.

/** The areas the guard knows, as guard.jq lists them */
export const GUARD_AREAS = [
  'skills',
  'agents',
  'queue',
  'desk',
  'cms',
  'headless'
] as const;

export type GuardLevel = 'self-merge' | 'hold';

/** An area with no row merges on its own */
export const DEFAULT_LEVEL: GuardLevel = 'self-merge';

const GLOB_MAX = 200;
const GLOB_RE = /^[A-Za-z0-9._@+*?-][A-Za-z0-9._@+*?/-]*$/;
const REASON_MAX = 200;

/** Why a glob is no hold rule; null when it is one */
export const globError = (glob: string): string | null => {
  if (glob === '') return 'Enter a glob.';
  if (glob.length > GLOB_MAX)
    return `A glob is at most ${GLOB_MAX} characters.`;
  if (!GLOB_RE.test(glob))
    return 'A glob uses letters, digits and . _ @ + * ? - /, and starts without a slash.';
  return null;
};

const hasControl = (text: string): boolean =>
  [...text].some((c) => {
    const n = c.codePointAt(0) ?? 0;
    return n < 32 || n === 127;
  });

/** Why a reason is no hold reason; null when it is one. The caller sends it trimmed */
export const reasonError = (reason: string): string | null => {
  const trimmed = reason.trim();
  if (trimmed === '') return 'Give a reason.';
  if (trimmed.length > REASON_MAX)
    return `A reason is at most ${REASON_MAX} characters.`;
  if (hasControl(trimmed)) return 'A reason has no control characters.';
  return null;
};

/** The key a guard request is tracked under: `hold-add`, `hold-remove <glob>` or `area <area>` */
export const guardKey = (
  op: NonNullable<CommandArgs['op']>,
  on = ''
): string => (on ? `${op} ${on}` : op);

/** The level an area is at: its row's, else the default */
export const levelOf = (
  rows: readonly GuardAreaRow[] | undefined,
  area: string
): GuardLevel =>
  rows?.find((r) => r.area === area)?.level === 'hold' ? 'hold' : DEFAULT_LEVEL;

/** The holds the file lists beyond the kernel's, which the desk does not edit */
export const fileHolds = (holds: readonly GuardHold[]): GuardHold[] =>
  holds.filter((h) => !h.kernel);

/** The kernel's rules, which hold for every change */
export const kernelHolds = (holds: readonly GuardHold[]): GuardHold[] =>
  holds.filter((h) => h.kernel);

/** The desk's own holds, by glob */
export const deskHolds = (
  rows: readonly GuardHoldRow[] | undefined
): GuardHoldRow[] =>
  [...(rows ?? [])].sort((a, b) => a.glob.localeCompare(b.glob));

// ---------- Capabilities ----------

/** One thing a source grants, with the credential it acts under where the source says */
export type CapLine = {
  label: string;
  items: string[];
  credential?: string;
};

export type CapGroup = { source: string; lines: CapLine[] };

export type CapView = {
  /** What each readable source grants, by source path */
  groups: CapGroup[];
  /** Sources the guard could not read; it treats each as a widening */
  unreadable: string[];
};

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((x): x is string => typeof x === 'string')
    : [];

/** `scope level` for each entry of a permissions map; null for a job without its own */
const permissions = (value: unknown): string[] =>
  Object.entries(record(value)).map(
    ([scope, level]) =>
      `${scope === '*' ? 'all scopes' : scope} ${typeof level === 'string' ? level : '?'}`
  );

const TOKEN = 'GITHUB_TOKEN';

/**
 * `build_caps` (capabilities.jq) as lines per source. Its sections are objects keyed by source
 * path; the hashes it keeps only to compare (`other`, `libdefs`, `agenthost` …) say nothing of what
 * is granted and are left out. A section of a shape it does not know adds nothing.
 */
export const capabilityView = (caps: Record<string, unknown>): CapView => {
  const by = new Map<string, CapLine[]>();
  const add = (source: string, line: CapLine): void => {
    by.set(source, [...(by.get(source) ?? []), line]);
  };
  const each = (
    section: string,
    fn: (source: string, value: unknown) => void
  ): void => {
    for (const [source, value] of Object.entries(record(caps[section])))
      fn(source, value);
  };
  const list = (section: string, label: string, credential?: string): void =>
    each(section, (source, value) => {
      const items = strings(value);
      if (items.length)
        add(source, { label, items, ...(credential ? { credential } : {}) });
    });

  list('allow', 'Allowed tools');
  list('deny', 'Denied tools');
  each('mode', (source, value) => {
    add(source, {
      label: 'Permission mode',
      items: [typeof value === 'string' ? value : 'default']
    });
  });
  list('hooks', 'Hooks');
  each('mcp', (source, value) => {
    const servers = Object.keys(record(value));
    if (servers.length) add(source, { label: 'MCP servers', items: servers });
  });
  each('tools', (source, value) => {
    const t = record(value);
    if (t.present === true)
      add(source, { label: 'Tools', items: strings(t.list) });
    else if (t.present === false)
      add(source, { label: 'Tools', items: ['all tools'] });
  });
  each('claude', (source, value) => {
    for (const [budget, run] of Object.entries(record(value))) {
      const r = record(run);
      const mode = typeof r.mode === 'string' ? r.mode : 'default';
      add(source, {
        label: `Session with budget ${budget}`,
        items: [
          `mode ${mode}`,
          ...strings(r.allowed).map((x) => `allow ${x}`),
          ...strings(r.disallowed).map((x) => `deny ${x}`)
        ]
      });
    }
  });
  list('denyarr', 'Denied by the launcher');
  each('budgets', (source, value) => {
    const items = Object.entries(record(value)).map(
      ([name, usd]) => `${name} $${String(usd)}`
    );
    if (items.length) add(source, { label: 'Budgets', items });
  });
  list('linear', 'Linear tools');
  list('sudoers', 'Sudo rules', 'sudo');
  each('dockerfile', (source, value) => {
    add(source, {
      label: 'Container user',
      items: [typeof value === 'string' ? value : 'root'],
      credential: 'the container'
    });
  });
  each('workflows', (source, value) => {
    const w = record(value);
    const top = permissions(w.top);
    add(source, {
      label: 'Permissions',
      items: top.length ? top : ['none set (the repository default)'],
      credential: TOKEN
    });
    for (const [job, perms] of Object.entries(record(w.jobs)))
      add(source, {
        label: `Job ${job}`,
        items: permissions(perms).length
          ? permissions(perms)
          : ['the top-level permissions'],
        credential: TOKEN
      });
    if (w.prt === true)
      add(source, {
        label: 'Trigger',
        items: ['pull_request_target'],
        credential: TOKEN
      });
  });
  each('scripts', (source, value) => {
    const files = Object.keys(record(value));
    if (files.length)
      add(source, { label: 'Scripts a session may run', items: files });
  });

  return {
    groups: [...by.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([source, lines]) => ({ source, lines })),
    unreadable: strings(caps.unreadable)
  };
};
