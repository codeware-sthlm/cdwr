import type {
  GuardAreaRow,
  GuardHoldRow,
  GuardRecordRow,
  GuardSuggestionRow
} from '../../supabase';
import type { CommandArgs } from '../commands';
import { plural } from '../format';
import type { Model } from '../model';
import type { GuardArea, GuardHold } from '../types';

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

/**
 * The key a guard request is tracked under: `hold-add`, `hold-remove <glob>`, `area <area>` (a
 * suggestion's Accept too, since it sets the area), or `suggest-decline <id>`
 */
export const guardKey = (
  op: NonNullable<CommandArgs['op']> | 'suggest-decline',
  on = ''
): string => (on ? `${op} ${on}` : op);

/** A stored level as one the guard knows; anything but `hold` reads as the default */
export const asLevel = (level: string | undefined): GuardLevel =>
  level === 'hold' ? 'hold' : DEFAULT_LEVEL;

/** The level an area is at: its row's, else the default */
export const levelOf = (
  rows: readonly GuardAreaRow[] | undefined,
  area: string
): GuardLevel => asLevel(rows?.find((r) => r.area === area)?.level);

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

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((x): x is string => typeof x === 'string')
    : [];

// ---------- The record and the suggestions ----------

/** The area that collects a change in none of the guard's areas; it has a record but no level */
export const OTHER_AREA = 'other';

type Count = Exclude<keyof GuardRecordRow, 'area'>;

/** Each count of the record as the line words it; `self_merged` is part of `merged`'s */
const COUNTS: readonly { key: Count; text: (r: GuardRecordRow) => string }[] = [
  {
    key: 'merged',
    text: (r) =>
      `${r.merged} merged${r.self_merged ? ` (${r.self_merged} on its own)` : ''}`
  },
  { key: 'self_merged', text: () => '' },
  { key: 'reverts', text: (r) => plural(r.reverts, 'revert', 'reverts') },
  {
    key: 'health_failed',
    text: (r) =>
      plural(r.health_failed, 'failed health check', 'failed health checks')
  },
  {
    key: 'sentry',
    text: (r) => plural(r.sentry, 'Sentry notice', 'Sentry notices')
  },
  { key: 'drops', text: (r) => plural(r.drops, 'drop', 'drops') },
  {
    key: 'copilot',
    text: (r) => plural(r.copilot, 'Copilot thread', 'Copilot threads')
  },
  { key: 'reopened', text: (r) => `${r.reopened} reopened` },
  { key: 'cancelled', text: (r) => `${r.cancelled} cancelled` }
];

/** An area's 30-day record; zeros when the view has no row for it */
export const recordOf = (
  rows: readonly GuardRecordRow[] | undefined,
  area: string
): GuardRecordRow =>
  rows?.find((r) => r.area === area) ?? {
    area,
    ...(Object.fromEntries(COUNTS.map(({ key }) => [key, 0])) as Record<
      Count,
      number
    >)
  };

const recordParts = (r: GuardRecordRow): string[] =>
  COUNTS.filter(({ key }) => r[key] > 0)
    .map(({ text }) => text(r))
    .filter(Boolean);

/** Whether anything counted toward the record */
export const hasEvents = (r: GuardRecordRow): boolean =>
  recordParts(r).length > 0;

/** The record's non-zero counts as one short line */
export const recordLine = (r: GuardRecordRow): string => {
  const parts = recordParts(r);
  return parts.length ? parts.join(' · ') : 'no agent PRs in 30 days';
};

/**
 * The suggestions still waiting for an answer, oldest first. Declined ones are out, and so is one
 * the area has answered: a level set on it after the suggestion (accepted, or Håkan chose
 * otherwise since), or the area already at the suggested level.
 */
export const openSuggestions = (
  rows: readonly GuardSuggestionRow[] | undefined,
  areas: readonly GuardAreaRow[] | undefined
): GuardSuggestionRow[] =>
  (rows ?? [])
    .filter(
      (s) =>
        s.declined_at === null &&
        levelOf(areas, s.area) !== asLevel(s.level) &&
        !(areas ?? []).some(
          (a) => a.area === s.area && Date.parse(a.at) > Date.parse(s.at)
        )
    )
    .sort((a, b) => a.at.localeCompare(b.at));

/** The areas the page lists: the ones the guard read, else the ones it knows, with no globs */
export const guardAreas = (m: Model): readonly GuardArea[] =>
  m.guard?.areas ?? GUARD_AREAS.map((area) => ({ area, globs: [] }));

/** What an area's pane shows */
export type GuardAreaPane = {
  area: string;
  globs: readonly string[];
  level: GuardLevel;
  /** Whether the view carries a record at all; without one the pane says nothing of the 30 days */
  hasRecord: boolean;
  record: GuardRecordRow;
  /** The suggestions still waiting for an answer on this area */
  suggestions: GuardSuggestionRow[];
};

/** The pane of an area; null for one the page does not list */
export const guardAreaPane = (m: Model, area: string): GuardAreaPane | null => {
  const found = guardAreas(m).find((a) => a.area === area);
  if (!found) return null;
  const rows = m.guardRows;
  return {
    area,
    globs: found.globs,
    level: levelOf(rows?.areas, area),
    hasRecord: Boolean(rows?.record?.length),
    record: recordOf(rows?.record, area),
    suggestions: openSuggestions(rows?.suggestions, rows?.areas).filter(
      (s) => s.area === area
    )
  };
};

/**
 * A suggestion's evidence as lines: a text, a list of texts, or an object's text and number
 * values as `key: value`. Anything else is left out, since the scheduler decides the shape.
 */
export const evidenceLines = (evidence: unknown): string[] => {
  if (typeof evidence === 'string') return evidence ? [evidence] : [];
  if (Array.isArray(evidence)) return strings(evidence).filter(Boolean);
  return Object.entries(record(evidence)).flatMap(([key, value]) =>
    typeof value === 'number' || (typeof value === 'string' && value)
      ? [`${key}: ${value}`]
      : []
  );
};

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
