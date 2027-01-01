import {
  isStruck,
  reviewFindingSchema,
  reviewOwnSchema,
  reviewSchema
} from '@codeware/shared/util/agent-review';
import { z } from 'zod';

import type {
  Attended,
  AttendedVerdict,
  CardDetails,
  DeployState,
  DeskDeploy,
  DevlogLast,
  DevlogNext,
  Idea,
  Job,
  JobHost,
  LaneFill,
  LiveState,
  LiveTarget,
  NotifyDial,
  NotifyLevel,
  NucApply,
  PlanProgress,
  PlanStep,
  QueueTreeNode,
  QueueView,
  ReviewRecord,
  SentryReport,
  SentryVerdict,
  SuggestNext,
  Suggested,
  ViewIssue,
  WatchApply,
  WatchApplyItem,
  WatchEntry,
  WatchMergeQueue
} from './types';
import { LANES } from './types';

// Line and description parsers for the queue_state, runs and usage text. Nothing here touches the DOM.

/** The fields of a `reviews` row the desk reads */
type ReviewRowLike = {
  id: number;
  host: string;
  at: string;
  brief: string;
  actions: unknown;
  findings: unknown;
  stale: unknown;
  suggestions: unknown;
  /** Absent before the migration, null when the review did not read the queue's own actions */
  own?: unknown;
  cost: number | null;
  model: string | null;
};

const looseReviewSchema = reviewSchema.extend({
  findings: z.array(z.unknown())
});

/** A `reviews` row with its jsonb parsed by the review schema; null when it does not parse. A bad `own` only drops `own` */
export const parseReviewRow = (row: ReviewRowLike): ReviewRecord | null => {
  // A finding this desk does not know is dropped alone, the rest of the review stays
  const parsed = looseReviewSchema.safeParse({
    brief: row.brief,
    actions: row.actions,
    findings: row.findings,
    stale: row.stale,
    suggestions: row.suggestions
  });
  const own = reviewOwnSchema.safeParse(row.own);
  return parsed.success
    ? {
        ...parsed.data,
        findings: parsed.data.findings.flatMap((f) => {
          const finding = reviewFindingSchema.safeParse(f);
          return finding.success ? [finding.data] : [];
        }),
        own: own.success ? own.data : null,
        id: row.id,
        host: row.host,
        at: row.at,
        cost: row.cost,
        model: row.model
      }
    : null;
};

type Dated = { createdAt?: string | null };

export const byCreated = (a: Dated, b: Dated): number =>
  String(a.createdAt).localeCompare(String(b.createdAt));

export function parsePlan(desc: string | null | undefined): PlanProgress {
  const lines = String(desc || '').split('\n');
  let steps = 0,
    done = 0,
    inTable = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line.startsWith('|')) {
      if (inTable) inTable = false;
      continue;
    }
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (!inTable) {
      if (
        /^step$/i.test(cells[0] || '') &&
        cells.some((c) => /^status$/i.test(c))
      )
        inTable = true;
      continue;
    }
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    steps++;
    if (/^done\b/i.test(cells[cells.length - 1] || '')) done++;
  }
  // A line of its own, as watch.jq reads it: a mention of the marker in the plan text isn't one
  const next =
    (desc || '').match(/^\s*\*\*Next:?\*\*:?\s*(.+)/im)?.[1]?.trim() || null;
  return { steps, done, next };
}

/** A step's Status cell that says it is under way */
const UNDER_WAY = /^(in progress|working|running|now|implementing|started)\b/i;

/** The rows of a description's Status table with how far each is: done, under way, or still to come */
export function parsePlanSteps(desc: string | null | undefined): PlanStep[] {
  const steps: PlanStep[] = [];
  let inTable = false;
  // The header's Status column, and the Step and What columns that hold the words
  let statusAt = -1;
  let wordsAt: number[] = [];
  for (const raw of String(desc || '').split('\n')) {
    const line = raw.trim();
    if (!line.startsWith('|')) {
      inTable = false;
      continue;
    }
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (!inTable) {
      statusAt = cells.findIndex((c) => /^status$/i.test(c));
      inTable = /^step$/i.test(cells[0] || '') && statusAt >= 0;
      wordsAt = cells.flatMap((c, n) => (/^(step|what)$/i.test(c) ? [n] : []));
      continue;
    }
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    const status = cells[statusAt] || '';
    // A numbered first column is the step's number, not its words
    const words = wordsAt.map((n) => cells[n] || '').filter(Boolean);
    const text = (
      /^\d+\.?$/.test(words[0] || '') ? words.slice(1) : words
    ).join(' · ');
    steps.push({
      text,
      mark: /^(done|dropped|skipped)\b/i.test(status)
        ? 'done'
        : UNDER_WAY.test(status)
          ? 'now'
          : 'next'
    });
  }
  return steps;
}

// The rest of the first line that starts with `prefix`, trimmed, or null. Lines are split on fixed
// separators rather than matched with `\s*…(.*)` patterns, which backtrack polynomially (CodeQL)
const lineAfter = (
  text: string | null | undefined,
  prefix: string
): string | null => {
  for (const raw of String(text ?? '').split('\n'))
    if (raw.startsWith(prefix)) return raw.slice(prefix.length).trim();
  return null;
};

// Linear's mention tags out of a line, and any stray angle bracket with them; the text is escaped
// again wherever it is rendered
const stripTags = (s: string): string => {
  // A character scan, not a regex: a tag is everything from `<` to the next `>`; an unclosed
  // `<` keeps the text after it, and no bracket survives
  let out = '';
  let tag: string | null = null;
  for (const ch of s) {
    if (ch === '<') {
      if (tag === null) tag = '';
    } else if (ch === '>') {
      tag = null;
    } else if (tag !== null) {
      tag += ch;
    } else {
      out += ch;
    }
  }
  return tag === null ? out : out + tag;
};

// The text between `open` and the next `close`, or '' when either is missing
const between = (line: string, open: string, close: string): string => {
  const start = line.indexOf(open);
  if (start < 0) return '';
  const end = line.indexOf(close, start + open.length);
  return end < 0 ? '' : line.slice(start + open.length, end);
};

// Suggested (COD-579): run.sh `suggested_line`, "YYYY-MM-DD · <n> idea(s)" with an optional ", then
// claude failed" or ", then stopped at the budget", "<n> ideas open" or "every lane full (open desk:5,...)", "nothing today", "stopped at the
// budget", "failed" or "no verdict". The old "COD-123 <title>" and "COD-123 still open" still read, for
// rows stored before the reel. Linear may wrap ids in mention tags.
export function parseSuggested(
  text: string | null | undefined
): Suggested | null {
  const after = lineAfter(text, 'Suggested:');
  const dot = after === null ? -1 : after.indexOf('·');
  if (after === null || dot < 0) return null;
  const date = after.slice(0, dot).trim();
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return null;
  const rest = stripTags(after.slice(dot + 1)).trim();
  // A run that made ideas is a reel first, whatever ended it
  const reel =
    /^(\d+) ideas?(?:, then (claude failed|stopped at the budget))?$/.exec(
      rest
    );
  if (reel)
    return {
      date,
      kind: 'reel',
      count: Number(reel[1]),
      then:
        reel[2] === undefined
          ? null
          : reel[2] === 'claude failed'
            ? 'failed'
            : 'cap',
      text: rest
    };
  const skipped = /^(\d+) ideas open$/.exec(rest);
  if (skipped)
    return { date, kind: 'skipped', count: Number(skipped[1]), text: rest };
  // Every lane full: the count is the ideas open in all of them
  const full = /^every lane full \(open ((?:[a-z]+:\d+,?)+)\)$/.exec(rest);
  if (full)
    return {
      date,
      kind: 'skipped',
      count: full[1]
        .split(',')
        .reduce((sum, lane) => sum + Number(lane.split(':')[1]), 0),
      text: rest
    };
  const id = /^[A-Z]+-\d+/.exec(rest)?.[0];
  if (id && /still open$/.test(rest))
    return { date, kind: 'open', ticket: id, text: rest };
  if (id)
    return {
      date,
      kind: 'suggested',
      ticket: id,
      title: rest.slice(id.length).trim(),
      text: rest
    };
  const kind =
    rest === 'nothing today'
      ? 'nothing'
      : /budget/.test(rest)
        ? 'cap'
        : rest === 'failed' || rest === 'claude failed'
          ? 'failed'
          : 'other';
  return { date, kind, text: rest };
}

// The checks the scheduler's `*_next` columns share
const isDay = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v);
// The gate's hour, when it starts: a whole hour of the day, or 24 for "not today", which the
// scheduler accepts as a setting
const isHour = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 24;
// A count, or null for none
const isCountOrNull = (v: unknown): v is number | null =>
  v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0);

// The scheduler's `devlog_next` column: {state, next, hour, text}; anything else is null
export function parseDevlogNext(value: unknown): DevlogNext | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null;
  const { state, next, hour, text } = value as Record<string, unknown>;
  if (
    state !== 'due' &&
    state !== 'done' &&
    state !== 'early' &&
    state !== 'off'
  )
    return null;
  // Only an off devlog has no next date
  const isDate = isDay(next);
  if (state === 'off' ? next !== null && !isDate : !isDate) return null;
  if (!isHour(hour)) return null;
  if (typeof text !== 'string') return null;
  return { state, next: isDate ? next : null, hour, text };
}

// A lane's open ideas against its quota
const isLaneFill = (v: unknown): v is LaneFill => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const { lane, open, quota } = v as Record<string, unknown>;
  return (
    LANES.some((l) => l === lane) &&
    typeof open === 'number' &&
    Number.isInteger(open) &&
    open >= 0 &&
    typeof quota === 'number' &&
    Number.isInteger(quota) &&
    quota >= 0
  );
};

// The scheduler's `suggest_next` column: {state, next, hour, open, cards, lanes, text}; anything else is
// null. A row from before the lanes has none, which reads as null.
export function parseSuggestNext(value: unknown): SuggestNext | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null;
  const { state, next, hour, open, cards, lanes, text } = value as Record<
    string,
    unknown
  >;
  if (
    state !== 'off' &&
    state !== 'done' &&
    state !== 'skipped' &&
    state !== 'early' &&
    state !== 'due' &&
    state !== 'unavailable'
  )
    return null;
  // Only a switched-off suggestion has no next date
  const isDate = isDay(next);
  if (state === 'off' ? next !== null && !isDate : !isDate) return null;
  if (!isHour(hour)) return null;
  // Both come from one read of Linear: a count, or neither
  if (!isCountOrNull(open) || !isCountOrNull(cards)) return null;
  if ((open === null) !== (cards === null)) return null;
  // One entry per lane, only with a read
  let fills: LaneFill[] | null = null;
  if (lanes !== undefined && lanes !== null) {
    if (open === null || !Array.isArray(lanes) || !lanes.every(isLaneFill))
      return null;
    fills = lanes;
  }
  if (typeof text !== 'string') return null;
  return {
    state,
    next: isDate ? next : null,
    hour,
    open,
    cards,
    lanes: fills,
    text
  };
}

// The `devlog` column, "YYYY-MM-DD · <outcome>"; null when empty or not that shape
export function parseDevlogLast(
  line: string | null | undefined
): DevlogLast | null {
  const dot = line ? line.indexOf('·') : -1;
  if (!line || dot < 0) return null;
  const date = line.slice(0, dot).trim();
  const text = line.slice(dot + 1).trim();
  return /^\d{4}-\d\d-\d\d$/.test(date) && text ? { date, text } : null;
}

// A suggestion's description, as the suggest-improvement skill writes it: Evidence bullets, What changes, Cost, Focus, Why now
export function parseIdea(desc: string | null | undefined): Idea | null {
  const text = String(desc || '');
  const section = (name: string): string =>
    (text.split(new RegExp('^## ' + name + '\\s*$', 'm'))[1] || '')
      .split(/^## /m)[0]
      .trim();
  const bullets = (s: string): string[] =>
    s
      .split('\n')
      .map((l) => l.match(/^\s*[-*]\s+(.*)$/)?.[1])
      .filter((b): b is string => Boolean(b));
  const evidence = section('Evidence'),
    change = section('What changes');
  if (!evidence && !change) return null;
  return {
    evidence: bullets(evidence),
    change,
    cost: section('Cost'),
    focus: section('Focus').split('\n')[0].split(',')[0].trim(),
    why: section('Why now')
      .split('\n')
      .filter((l) => !/^Accept:/.test(l.trim()))
      .join('\n')
      .trim()
  };
}

const SENTRY_VERDICTS: readonly SentryVerdict[] = ['bug', 'transient', 'noise'];

// An https URL on a sentry host: sentry.io, codeware.sentry.io or a self-hosted sentry.<domain>
const isSentryUrl = (url: string): boolean => {
  try {
    const { protocol, hostname } = new URL(url);
    return (
      protocol === 'https:' &&
      (hostname === 'sentry.io' ||
        hostname.endsWith('.sentry.io') ||
        hostname.startsWith('sentry.'))
    );
  } catch {
    return false;
  }
};

// A sentry ticket, as the triage-sentry skill writes it: "**Verdict: bug.** <reason>", a line
// "- Release <release>, environment <environment>, tenant <tenant or not tagged>" and the Sentry issue as an attachment.
// Linear stores a `-` bullet back as `*`, so either reads
export function parseSentry(
  desc: string | null | undefined,
  attachments: readonly { url: string }[]
): SentryReport {
  const lines = String(desc ?? '')
    .split('\n')
    .map((l) => l.trim());
  const verdictLine = lines.find((l) => l.startsWith('**Verdict: '));
  const verdict =
    SENTRY_VERDICTS.find((v) =>
      verdictLine?.startsWith(`**Verdict: ${v}.**`)
    ) ?? null;
  const facts =
    lines
      .find((l) => /^[-*] Release /.test(l))
      ?.slice('- Release '.length)
      .trim() ?? null;
  const envAt = facts?.indexOf(', environment ') ?? -1;
  const tenantAt = facts?.lastIndexOf(', tenant ') ?? -1;
  const release = facts && envAt >= 0 ? facts.slice(0, envAt).trim() : null;
  const tenant =
    facts && tenantAt >= 0 ? facts.slice(tenantAt + 9).trim() : null;
  return {
    verdict,
    release: release || null,
    tenant: tenant || null,
    url: attachments.find((a) => isSentryUrl(a.url))?.url ?? null
  };
}

// Unticked, unstruck items of the checklist block `heading` (lower case) in the newest "**Agent: PR ready**" comment
function uncheckedItems(
  comments: readonly (Dated & { body?: string | null })[] | null | undefined,
  heading: string
): string[] {
  const c = (comments || [])
    .filter((x) => String(x.body || '').startsWith('**Agent: PR ready**'))
    .sort(byCreated)
    .pop();
  if (!c) return [];
  const lines = String(c.body).split('\n');
  const at = lines.findIndex(
    (l) =>
      l
        .trim()
        .replace(/^\*\*|\*\*$/g, '')
        .toLowerCase() === heading
  );
  if (at < 0) return [];
  const items: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (/^\s*$/.test(l)) continue;
    const open = l.match(/^\s*[-*] \[ \] (.*)$/);
    if (open) {
      // A struck item is dropped, not waiting
      if (!isStruck(open[1])) items.push(open[1].trim());
      continue;
    }
    if (/^\s*[-*] \[[xX]\] /.test(l)) continue;
    break;
  }
  return items;
}

// Unticked items of the newest "**Agent: PR ready**" comment's "Hand-off checklist:" block, as watch.jq `handoffs` reads them
export function parseHandoffs(
  comments: readonly (Dated & { body?: string | null })[] | null | undefined
): string[] {
  return uncheckedItems(comments, 'hand-off checklist:');
}

// Unticked items of the same comment's "After the merge, the agent checks:" block, as watch.jq `merge_checks` reads them
export function parseMergeChecks(
  comments: readonly (Dated & { body?: string | null })[] | null | undefined
): string[] {
  return uncheckedItems(comments, 'after the merge, the agent checks:');
}

/** When a person answered the agent: the newest comment's time when it is not the agent's (as watch.jq `answered`), else null */
export function answeredAt(
  comments: readonly (Dated & { body?: string | null })[] | null | undefined
): string | null {
  const newest = (comments || []).slice().sort(byCreated).pop();
  if (
    !newest ||
    String(newest.body || '')
      .trimStart()
      .startsWith('**Agent')
  )
    return null;
  return newest.createdAt ?? null;
}

/** One line of the "Apply list:" block of the agent's PR-ready comment */
export type ApplyItem = {
  /** The item text before its outcome */
  text: string;
  spec: string;
  kind: string;
  args: string[];
  afterDeploy: boolean;
  checked: boolean;
  dropped: boolean;
  /** What the NUC wrote after " · "; null while nothing is said */
  outcome: string | null;
};

// The newest "**Agent: PR ready**" comment's "Apply list:" block, by the rules of watch.jq and `cdwr agent apply-list`
export function parseApplyList(
  comments: readonly (Dated & { body?: string | null })[] | null | undefined
): ApplyItem[] {
  const c = (comments || [])
    .filter((x) => String(x.body || '').startsWith('**Agent: PR ready**'))
    .sort(byCreated)
    .pop();
  if (!c) return [];
  const lines = String(c.body).split('\n');
  const at = lines.findIndex(
    (l) =>
      l
        .trim()
        .replace(/^\*\*|\*\*$/g, '')
        .toLowerCase() === 'apply list:'
  );
  if (at < 0) return [];
  const items: ApplyItem[] = [];
  for (const l of lines.slice(at + 1)) {
    if (/^\s*$/.test(l)) continue;
    const m = l.match(/^\s*[-*] \[( |x|X)\] (.*)$/);
    if (!m) break;
    const text = m[2].trim();
    const checked = m[1] !== ' ';
    const cut = text.indexOf(' · ');
    const spec = (cut < 0 ? text : text.slice(0, cut)).trim();
    const outcome = cut < 0 ? null : text.slice(cut + 3).trim();
    const tokens = spec.split(/\s+/).filter(Boolean);
    const afterDeploy = tokens.length > 0 && tokens.at(-1) === 'after-deploy';
    if (afterDeploy) tokens.pop();
    items.push({
      text,
      spec,
      kind: tokens[0] ?? '',
      args: tokens.slice(1),
      afterDeploy,
      checked,
      dropped: !checked && isStruck(text),
      outcome
    });
  }
  return items;
}

/** Items that still wait for someone: not applied, not dropped */
export const openApply = (items: readonly ApplyItem[]): ApplyItem[] =>
  items.filter((i) => !i.checked && !i.dropped);

// The queue state and runs: a "Last run:" line, an "Attended:" line, a "Job:" line, then a table of runs that weren't idle, newest first
// Job: on launchd "every 10 min · install current", "· install out of date (run.sh, interval)" or "· install unknown";
// in the agent-host container "· image sha-9c7a20d", "· image sha-9c7a20d out of date (run.sh, …)", or "· image" with no
// commit for a local build (the CI build passes AGENT_IMAGE_SHA).
// With the listener up the interval reads "live · fallback 60 min" instead of "every 10 min".
// queue_state ends with "· paused" while the queue is paused.
// "· held: background, 7-day projected 92%" comes before it while the usage gate holds a group of launches.
const parseHold = (line: string): Job['hold'] => {
  const m = line.match(/·\s*held: (all|work|background), ([^·]+?)\s*(?:·|$)/);
  return m
    ? { group: m[1] as 'all' | 'work' | 'background', text: m[2] }
    : null;
};

export function parseJob(text: string | null | undefined): Job | null {
  const line = lineAfter(text, 'Job:');
  if (!line) return null;
  const live = /\blive\b/.test(line);
  const minutes =
    Number(line.match(/fallback (\d+) min/)?.[1]) ||
    Number(line.match(/every (\d+) min/)?.[1]) ||
    null;
  const host: JobHost | null = /·\s*image\b/.test(line)
    ? 'container'
    : /·\s*install\b/.test(line)
      ? 'launchd'
      : null;
  const rev = line.match(/·\s*image (sha-[0-9a-f]{7,40})\b/)?.[1] || null;
  const install = /out of date/.test(line)
    ? 'stale'
    : /install current/.test(line) ||
        (host === 'container' && !/unknown/.test(line))
      ? 'current'
      : 'unknown';
  return {
    line,
    minutes,
    live,
    host,
    rev,
    install,
    items: between(line, 'out of date (', ')'),
    paused: /·\s*paused\b/.test(line),
    hold: parseHold(line)
  };
}

const VERDICTS: readonly AttendedVerdict[] = ['running', 'run now', 'idle'];

// Attended (COD-545): watch.jq `attended_line`, what an attended /work-queue would take now.
// "running: COD-1 · <Next line>", "run now: COD-2 answered" (or review feedback, conflicts with main, merged comment, ready, take over COD-3 …),
// "idle: waits on …; limit 3/5". Missing when the scheduler couldn't compute one. Linear may wrap ids in mention tags.
export function parseAttended(
  text: string | null | undefined
): Attended | null {
  const after = lineAfter(text, 'Attended:');
  if (after === null) return null;
  const verdict = VERDICTS.find((v) => after.startsWith(`${v}:`));
  if (!verdict) return null;
  return {
    verdict,
    text: stripTags(after.slice(verdict.length + 1)).trim()
  };
}

// The queue view (watch.jq `queue_view`, COD-556): a fenced JSON block in the queue state, the one
// source of what the agent takes next, what the limit holds, and what waits on Håkan before and after.
// As lenient as the page always was: only `limit` and `table` must be present, the rest gets defaults.
const pr = z.union([z.number(), z.string()]).nullish();
// A field watch.jq may leave out or emit as null, read as absent
const opt = <T extends z.ZodTypeAny>(item: T) =>
  item.nullish().transform((v) => v ?? undefined);
const list = <T extends z.ZodTypeAny>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((v) => v || []);

// A malformed entry is dropped alone, not the view
const labelEntry = z.object({
  ticket: z.string(),
  parent: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  blockers: list(z.string())
});

const gapEntry = z.object({
  id: z.string(),
  ticket: z.string(),
  title: opt(z.string()),
  kind: z.string(),
  what: z.string(),
  fix: z.string(),
  candidate: z
    .boolean()
    .nullish()
    .transform((v) => (v ? true : undefined)),
  rows: z
    .array(z.string())
    .nullish()
    .transform((v) => (v?.length ? v : undefined)),
  since: opt(z.string()),
  retry: z
    .boolean()
    .nullish()
    .transform((v) => (v === false ? false : undefined))
});

const nullable = <T extends z.ZodType>(schema: T) =>
  schema.nullish().transform((v) => v ?? null);

const nullableText = z
  .string()
  .nullish()
  .catch(null)
  .transform((v) => v ?? null);

// A linked ticket of a card's details: one without an id is dropped alone
const detailsLink = z.object({
  ticket: z.string(),
  title: nullableText,
  state: nullableText
});

const detailsList = <T extends z.ZodTypeAny>(item: T) =>
  z
    .array(z.unknown())
    .nullish()
    .catch(null)
    .transform((v) =>
      (v ?? []).flatMap((x) => {
        const p = item.safeParse(x);
        return p.success ? [p.data as z.output<T>] : [];
      })
    );

// Every field reads as missing on its own, so an older or malformed field drops only itself
const cardDetailsSchema = z.object({
  state: nullableText,
  priority: z
    .number()
    .nullish()
    .catch(null)
    .transform((v) => v ?? null),
  labels: z
    .array(z.unknown())
    .nullish()
    .catch(null)
    .transform((v) =>
      (v ?? []).filter((x): x is string => typeof x === 'string')
    ),
  description: nullableText,
  comment: z
    .object({
      by: z.enum(['agent', 'person']),
      at: z.string(),
      text: z.string()
    })
    .nullish()
    .catch(null)
    .transform((v) => v ?? null),
  parent: detailsLink
    .nullish()
    .catch(null)
    .transform((v) => v ?? null),
  children: detailsList(detailsLink),
  blockers: detailsList(z.object({ ticket: z.string(), state: nullableText })),
  updatedAt: nullableText
});

/** A card's details; null when the value is not an object, so only the fold goes, never the card or the view */
export const parseCardDetails = (value: unknown): CardDetails | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null;
  const p = cardDetailsSchema.safeParse(value);
  return p.success ? p.data : null;
};

/** The view's details by ticket; a malformed entry is dropped alone, anything else reads as none */
const parseDetailsMap = (value: unknown): Record<string, CardDetails> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return {};
  const out: Record<string, CardDetails> = {};
  for (const [ticket, raw] of Object.entries(value)) {
    const d = parseCardDetails(raw);
    if (d !== null) out[ticket] = d;
  }
  return out;
};

const notReadyEntry = z.object({
  details: z.unknown().optional().transform(parseCardDetails),
  ticket: z.string(),
  title: nullable(z.string()),
  createdAt: nullable(z.string()),
  updatedAt: nullable(z.string()),
  changedAt: nullableText,
  parent: z
    .object({ ticket: z.string(), title: nullable(z.string()) })
    .nullish()
    .catch(null)
    .transform((v) => v ?? null),
  blockers: z
    .array(z.unknown())
    .nullish()
    .transform((v) =>
      (v ?? []).filter((x): x is string => typeof x === 'string')
    ),
  why: z
    .enum(['question', 'unblocked'])
    .nullish()
    .catch(null)
    .transform((v) => v ?? null),
  asks: nullable(z.string()),
  sentry: z
    .boolean()
    .nullish()
    .catch(false)
    .transform((v) => v === true)
});

// A node's children are parsed one by one too: a malformed child is dropped without its parent
const treeNode: z.ZodType<QueueTreeNode, unknown> = z.lazy(() =>
  z.object({
    ticket: z.string(),
    title: z
      .string()
      .nullish()
      .transform((v) => v ?? null),
    state: z
      .string()
      .nullish()
      .transform((v) => v ?? null),
    label: z
      .string()
      .nullish()
      .transform((v) => v ?? null),
    pr: z
      .number()
      .nullish()
      .transform((v) => v ?? null),
    // An older scheduler sends none
    position: z
      .number()
      .nullish()
      .transform((v) => v ?? null),
    // An older scheduler sends none
    waiting: z
      .boolean()
      .nullish()
      .transform((v) => v === true),
    blockers: list(z.string()),
    // An older scheduler sends the kind alone, always a real gap
    gaps: list(
      z.union([
        z.string().transform((kind) => ({ kind, candidate: false })),
        z.object({
          kind: z.string(),
          candidate: z
            .boolean()
            .nullish()
            .transform((v) => v === true)
        })
      ])
    ),
    truncated: z
      .boolean()
      .nullish()
      .transform((v) => (v ? true : undefined)),
    children: z
      .array(z.unknown())
      .nullish()
      .transform((v) =>
        (v ?? []).flatMap((x) => {
          const p = treeNode.safeParse(x);
          return p.success ? [p.data] : [];
        })
      )
  })
);

const renovateEntry = z.object({
  pr: z.union([z.number(), z.string()]),
  title: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  state: z.enum(['failing', 'conflicting', 'tended']),
  ticket: z
    .string()
    .nullish()
    .transform((v) => v ?? null)
});

// An older view has no n, label or at: the item's place, no label and the entry's time
const requestItem = z.object({
  n: z.number().nullish(),
  kind: z.enum(['label', 'attend', 'do']),
  target: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  label: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  action: z.string(),
  reason: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  at: z.string().nullish()
});

// An item that fails to parse is dropped alone, and a request left without one with it
const requestEntry = z
  .object({
    ticket: z.string(),
    title: z
      .string()
      .nullish()
      .transform((v) => v ?? null),
    at: z.string(),
    why: z.string(),
    items: z.array(z.unknown()).transform((v) =>
      v.flatMap((x) => {
        const p = requestItem.safeParse(x);
        return p.success ? [p.data] : [];
      })
    )
  })
  .refine((r) => r.items.length > 0)
  .transform((r) => ({
    ...r,
    items: r.items.map(({ n, at, ...item }, i) => ({
      ...item,
      n: n ?? i + 1,
      at: at ?? r.at
    }))
  }));

const textOrNull = z
  .string()
  .nullish()
  .catch(null)
  .transform((v) => v ?? null);

// Older views have no guard; a malformed entry is dropped alone, a malformed field reads as missing
const guardSchema = z
  .object({
    at: textOrNull,
    holds: z
      .array(z.unknown())
      .nullish()
      .catch(null)
      .transform((v) =>
        (v ?? []).flatMap((x) => {
          const p = z
            .object({
              glob: z.string(),
              reason: z.string(),
              kernel: z.boolean().nullish()
            })
            .safeParse(x);
          return p.success
            ? [{ ...p.data, kernel: p.data.kernel === true }]
            : [];
        })
      ),
    areas: z
      .array(z.unknown())
      .nullish()
      .catch(null)
      .transform((v) =>
        (v ?? []).flatMap((x) => {
          const p = z
            .object({ area: z.string(), globs: z.array(z.string()) })
            .safeParse(x);
          return p.success ? [p.data] : [];
        })
      ),
    config: z
      .object({ holds: z.array(z.unknown()), areas: z.array(z.unknown()) })
      .nullish()
      .catch(null)
      .transform((v) => v ?? null),
    configError: textOrNull,
    capabilities: z
      .record(z.string(), z.unknown())
      .nullish()
      .catch(null)
      .transform((v) => v ?? null),
    held: z
      .array(z.unknown())
      .nullish()
      .catch(null)
      .transform((v) =>
        (v ?? []).flatMap((x) => {
          const p = z
            .object({
              ticket: z.string(),
              pr: z.number().nullish(),
              title: textOrNull,
              at: textOrNull,
              reason: z
                .string()
                .nullish()
                .transform((r) => r ?? ''),
              widened: z
                .array(z.unknown())
                .nullish()
                .transform((w) =>
                  (w ?? []).filter((i): i is string => typeof i === 'string')
                )
            })
            .safeParse(x);
          return p.success ? [{ ...p.data, pr: p.data.pr ?? null }] : [];
        })
      )
  })
  .nullish()
  .catch(null)
  .transform((v) => v ?? null);

const sessionEntry = z.object({
  id: z.string(),
  host: textOrNull,
  kind: z
    .string()
    .nullish()
    .catch(null)
    .transform((v) => v ?? 'attended'),
  ticket: textOrNull,
  startedAt: textOrNull,
  lastSeen: textOrNull,
  state: textOrNull
});

// A missing or mistyped waitsFor reads as absent, so the item still lists; a blocker wait
// with mistyped tickets stays a wait, with none
const waitsFor = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('session'),
      host: textOrNull,
      ticket: textOrNull
    }),
    z.object({
      kind: z.literal('blocker'),
      tickets: z.array(z.string()).catch([])
    })
  ])
  .nullish()
  .catch(null)
  .transform((v) => v ?? undefined);

// A missing or malformed planHold reads as absent: the model then shows the defaults
const planHoldSchema = z
  .object({ background: z.number(), work: z.number(), read: z.boolean() })
  .nullish()
  .catch(null)
  .transform((v) => v ?? undefined);

const queueViewSchema = z
  .object({
    guard: guardSchema,
    planHold: planHoldSchema,
    at: opt(z.string()),
    limit: z.object({ used: z.number(), max: z.number() }).passthrough(),
    session: z
      .object({
        state: z.string(),
        detail: z.string().nullish(),
        id: z.string().nullish(),
        ticket: z.string().nullish(),
        lastSeen: z.string().nullish()
      })
      .passthrough()
      .nullish()
      .transform((v) => v || { state: 'none' }),
    // Older views have no sessions; a malformed entry is dropped alone
    sessions: z
      .array(z.unknown())
      .nullish()
      .catch(null)
      .transform((v) =>
        (v ?? []).flatMap((x) => {
          const p = sessionEntry.safeParse(x);
          return p.success ? [p.data] : [];
        })
      ),
    next: list(
      z.object({
        ticket: z.string(),
        reason: opt(z.string()),
        detail: z.string().nullish(),
        waitsFor
      })
    ),
    held: z
      .object({
        tickets: list(z.string()),
        free: list(
          z.object({
            action: opt(z.string()),
            ticket: opt(z.string()),
            pr,
            value: opt(z.union([z.number(), z.string()]))
          })
        )
      })
      .nullish()
      .transform((v) => v || { tickets: [], free: [] }),
    parked: list(
      z.object({
        ticket: z.string(),
        wait: opt(z.string()),
        pr,
        holder: z.string().nullish(),
        since: opt(z.string()),
        resolved: z.boolean().nullish(),
        outcome: z.string().nullish(),
        resolvedAt: opt(z.string()),
        // Only a wait on Copilot has these, and older views have neither; a mistyped one reads as missing
        copilot: z
          .enum(['none', 'requested', 'reviewed'])
          .nullish()
          .catch(null)
          .transform((v) => v ?? null),
        copilotAsked: z
          .object({
            at: z.string(),
            ok: z.boolean(),
            why: z
              .string()
              .nullish()
              .transform((v) => v ?? null)
          })
          .nullish()
          .catch(null)
          .transform((v) => v ?? null)
      })
    ),
    blocked: list(z.object({ ticket: z.string(), blockers: list(z.string()) })),
    // Older views have no renovate; a malformed entry is dropped alone
    renovate: z
      .array(z.unknown())
      .nullish()
      .transform((v) =>
        (v ?? []).flatMap((x) => {
          const p = renovateEntry.safeParse(x);
          return p.success ? [p.data] : [];
        })
      ),
    // Older views have no audit; a malformed entry is dropped alone
    audit: z
      .array(z.unknown())
      .nullish()
      .transform((v) =>
        (v ?? []).flatMap((x) => {
          const p = gapEntry.safeParse(x);
          return p.success ? [p.data] : [];
        })
      ),
    // Older views have no requests; a malformed entry is dropped alone
    requests: z
      .array(z.unknown())
      .nullish()
      .transform((v) =>
        (v ?? []).flatMap((x) => {
          const p = requestEntry.safeParse(x);
          return p.success ? [p.data] : [];
        })
      ),
    // Older views have no notReady; a malformed row is dropped alone
    notReady: z
      .array(z.unknown())
      .nullish()
      .transform((v) =>
        (v ?? []).flatMap((x) => {
          const p = notReadyEntry.safeParse(x);
          return p.success ? [p.data] : [];
        })
      ),
    // Older views have no details; a malformed entry is dropped alone
    details: z.unknown().optional().transform(parseDetailsMap),
    // Older views have no tree; a malformed node is dropped alone
    tree: z
      .array(z.unknown())
      .nullish()
      .transform((v) =>
        (v ?? []).flatMap((x) => {
          const p = treeNode.safeParse(x);
          return p.success ? [p.data] : [];
        })
      ),
    table: z.object({
      before: list(z.object({ ticket: z.string(), kind: opt(z.string()) })),
      label: z
        .array(z.unknown())
        .nullish()
        .transform((v) =>
          (v ?? []).flatMap((x) => {
            const p = labelEntry.safeParse(x);
            return p.success ? [p.data] : [];
          })
        ),
      after: list(
        z.object({
          ticket: z.string(),
          kind: opt(z.string()),
          pr,
          items: opt(z.array(z.string())),
          held: z
            .string()
            .nullish()
            .catch(null)
            .transform((v) => v ?? null),
          approved: z
            .boolean()
            .nullish()
            .catch(false)
            .transform((v) => v ?? false),
          reviewRequired: z
            .boolean()
            .nullish()
            .catch(false)
            .transform((v) => v ?? false),
          reviewPaths: z
            .array(z.unknown())
            .nullish()
            .catch(null)
            .transform((v) =>
              v ? v.filter((x): x is string => typeof x === 'string') : null
            ),
          before: z
            .array(z.unknown())
            .nullish()
            .catch(null)
            .transform((v) =>
              (v ?? []).filter((x): x is string => typeof x === 'string')
            )
        })
      )
    })
  })
  .passthrough();

export const validateQueueView = (v: unknown): QueueView | null => {
  const parsed = queueViewSchema.safeParse(v);
  if (!parsed.success) return null;
  const {
    guard,
    planHold,
    at,
    limit,
    session,
    sessions,
    next,
    held,
    parked,
    blocked,
    renovate,
    audit,
    requests,
    notReady,
    details,
    tree,
    table
  } = parsed.data;
  return {
    // Left out of a view that has none, like the other parts older views lack
    ...(guard ? { guard } : {}),
    ...(planHold ? { planHold } : {}),
    at,
    limit,
    session,
    sessions,
    next,
    held,
    parked,
    blocked,
    renovate,
    audit,
    requests,
    notReady,
    // Left out of a view that has none
    ...(Object.keys(details).length > 0 ? { details } : {}),
    tree,
    table
  };
};

const WATCH_STATES: readonly WatchEntry['state'][] = [
  'open',
  'queued',
  'failing',
  'conflicting',
  'merged',
  'closed'
];
const COPILOT_STATES: readonly NonNullable<WatchEntry['copilot']>[] = [
  'none',
  'requested',
  'reviewed'
];

const MERGEABLE_STATES: readonly NonNullable<WatchEntry['mergeable']>[] = [
  'MERGEABLE',
  'CONFLICTING',
  'UNKNOWN'
];

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

const LIVE_KINDS: readonly LiveTarget['kind'][] = [
  'fly',
  'agent-image',
  'desk-image'
];
const LIVE_STATES: readonly LiveTarget['state'][] = [
  'live',
  'deploying',
  'failed',
  'not affected',
  'unknown'
];

/** One target of a watch entry's `live`; one without a name or a known state is dropped, an unknown kind reads as `fly` */
const parseLiveTarget = (raw: unknown): LiveTarget | null => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return null;
  const t: Record<string, unknown> = { ...raw };
  const state = LIVE_STATES.find((s) => s === t.state);
  if (typeof t.target !== 'string' || t.target === '' || !state) return null;
  return {
    target: t.target,
    kind: LIVE_KINDS.find((k) => k === t.kind) ?? 'fly',
    sha: typeof t.sha === 'string' && t.sha !== '' ? t.sha : null,
    state,
    reason: typeof t.reason === 'string' && t.reason !== '' ? t.reason : null,
    run:
      typeof t.run === 'string' && t.run.startsWith('https://github.com/')
        ? t.run
        : null
  };
};

/** A watch entry's `live`; anything malformed, without a time or a target reads as undefined, so it never breaks the entry */
const parseLive = (json: unknown): LiveState | undefined => {
  if (typeof json !== 'object' || json === null || Array.isArray(json))
    return undefined;
  const l: Record<string, unknown> = { ...json };
  if (
    typeof l.at !== 'string' ||
    Number.isNaN(Date.parse(l.at)) ||
    !Array.isArray(l.targets)
  )
    return undefined;
  const targets = l.targets
    .map(parseLiveTarget)
    .filter((t): t is LiveTarget => t !== null);
  if (!targets.length) return undefined;
  return { at: l.at, done: l.done === true, targets };
};

const APPLY_STATUSES: readonly WatchApplyItem['status'][] = [
  'pending',
  'applied',
  'refused'
];

/** A parseable ISO time, else null */
const isoTime = (v: unknown): string | null =>
  typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null;

/** An apply item of a watch entry; one without a spec or a known status is dropped */
const parseApplyItem = (raw: unknown): WatchApplyItem | null => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return null;
  const i: Record<string, unknown> = { ...raw };
  const status = APPLY_STATUSES.find((s) => s === i.status);
  if (typeof i.spec !== 'string' || i.spec === '' || !status) return null;
  return { spec: i.spec, status, outcome: text(i.outcome) };
};

/** A watch entry's `apply`; anything malformed reads as undefined, so it never breaks the entry */
const parseWatchApply = (json: unknown): WatchApply | undefined => {
  if (typeof json !== 'object' || json === null || Array.isArray(json))
    return undefined;
  const a: Record<string, unknown> = { ...json };
  if (!Array.isArray(a.items)) return undefined;
  return {
    done: a.done === true,
    invalid: text(a.invalid),
    stoppedAt: isoTime(a.stoppedAt),
    items: a.items
      .map(parseApplyItem)
      .filter((i): i is WatchApplyItem => i !== null)
  };
};

/**
 * A watch entry's `autoMerge` as far as the merge queue's refusal goes; undefined without one. A held
 * drop's time is the entry's `removedAt`: `removed` keeps only the retry's
 */
const parseMergeQueue = (
  json: unknown,
  removedAt: unknown
): WatchMergeQueue | undefined => {
  if (typeof json !== 'object' || json === null || Array.isArray(json))
    return undefined;
  const a: Record<string, unknown> = { ...json };
  const removed: Record<string, unknown> | null =
    typeof a.removed === 'object' && a.removed !== null
      ? { ...a.removed }
      : null;
  const held = text(a.held);
  if (!removed && !held?.startsWith('merge queue refused')) return undefined;
  return {
    reason: text(removed?.reason) ?? held ?? 'no reason given',
    at: (held ? isoTime(removedAt) : null) ?? isoTime(removed?.at),
    held
  };
};

/**
 * A host's watch.json by ticket. An entry without a PR number or a known state is dropped alone;
 * a field of the wrong type reads as missing, and older entries lack `ci`, `threads`, `copilot`, `draft`, `mergeable`, `reviewNeeded`, `reviewPaths`, `reviewWhy`, `reviewDismissed`, `anyApprover`, `live`, `apply`, `autoMerge` and `mergedAt`.
 */
export const parseWatch = (json: unknown): Map<string, WatchEntry> => {
  const entries = new Map<string, WatchEntry>();
  if (typeof json !== 'object' || json === null || Array.isArray(json))
    return entries;
  for (const [ticket, raw] of Object.entries(json)) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const e: Record<string, unknown> = { ...raw };
    const pr = num(e.pr);
    const state = WATCH_STATES.find((s) => s === e.state);
    if (pr === null || state === undefined) continue;
    const live = parseLive(e.live);
    const apply = parseWatchApply(e.apply);
    const mergeQueue = parseMergeQueue(e.autoMerge, e.removedAt);
    const mergedAt = isoTime(e.mergedAt);
    entries.set(ticket, {
      pr,
      state,
      unresolved: num(e.unresolved) ?? 0,
      threads: num(e.threads),
      conflicting: typeof e.conflicting === 'boolean' ? e.conflicting : null,
      draft: e.draft === true,
      mergeable: MERGEABLE_STATES.find((s) => s === e.mergeable) ?? null,
      ci: typeof e.ci === 'string' ? e.ci : null,
      copilot: COPILOT_STATES.find((s) => s === e.copilot) ?? null,
      reviewNeeded: e.reviewNeeded === true,
      reviewWhy: typeof e.reviewWhy === 'string' ? e.reviewWhy : null,
      reviewDismissed: e.reviewDismissed === true,
      anyApprover: e.anyApprover === true,
      reviewPaths: Array.isArray(e.reviewPaths)
        ? e.reviewPaths.filter((x): x is string => typeof x === 'string')
        : null,
      at: typeof e.at === 'string' ? e.at : null,
      ...(mergedAt ? { mergedAt } : {}),
      ...(live ? { live } : {}),
      ...(apply ? { apply } : {}),
      ...(mergeQueue ? { mergeQueue } : {})
    });
  }
  return entries;
};

const DEPLOY_PHASES: readonly DeployState['phase'][] = [
  'checking',
  'ok',
  'rolled-back',
  'stuck'
];

const text = (v: unknown): string | null =>
  typeof v === 'string' && v !== '' ? v : null;

const DESK_PHASES: readonly DeskDeploy['phase'][] = [
  'ok',
  'rolled-back',
  'stuck'
];

/** The `desk` of a deploy.json; anything without a tag and a known phase reads as undefined, so it never breaks the record */
const parseDeskDeploy = (json: unknown): DeskDeploy | undefined => {
  if (typeof json !== 'object' || json === null || Array.isArray(json))
    return undefined;
  const e: Record<string, unknown> = { ...json };
  const tag = text(e.tag);
  const phase = DESK_PHASES.find((p) => p === e.phase);
  if (tag === null || !phase) return undefined;
  const at = text(e.at);
  return {
    tag,
    previous: text(e.previous),
    at: at !== null && !Number.isNaN(Date.parse(at)) ? at : null,
    phase,
    reason: text(e.reason),
    failed: text(e.failed)
  };
};

/** The `nuc` of a deploy.json; anything without a phase reads as undefined, so it never breaks the record */
const parseNucApply = (json: unknown): NucApply | undefined => {
  if (typeof json !== 'object' || json === null || Array.isArray(json))
    return undefined;
  const e: Record<string, unknown> = { ...json };
  const phase = text(e.phase);
  if (phase === null) return undefined;
  return {
    sha: text(e.sha),
    main: text(e.main),
    at: isoTime(e.at),
    phase,
    reason: text(e.reason)
  };
};

/**
 * A host's deploy.json. Anything that is not an object with a tag, a known phase and a time reads
 * as undefined; a field of the wrong type reads as missing.
 */
export const parseDeploy = (json: unknown): DeployState | undefined => {
  if (typeof json !== 'object' || json === null || Array.isArray(json))
    return undefined;
  const e: Record<string, unknown> = { ...json };
  const tag = text(e.tag);
  const at = text(e.at);
  const phase = DEPLOY_PHASES.find((p) => p === e.phase);
  if (tag === null || at === null || Number.isNaN(Date.parse(at)) || !phase)
    return undefined;
  const desk = parseDeskDeploy(e.desk);
  const nuc = parseNucApply(e.nuc);
  return {
    tag,
    previous: text(e.previous),
    at,
    by: e.by === 'self' || e.by === 'mac' ? e.by : null,
    phase,
    reason: text(e.reason),
    failed: text(e.failed),
    ...(desk ? { desk } : {}),
    ...(nuc ? { nuc } : {})
  };
};

export const NOTIFY_LEVELS: readonly NotifyLevel[] = [
  'urgent',
  'action',
  'all'
];

const UTC_STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;

/** A host's notification dial (the `queue_state` row's `notify`); an unknown level reads as undefined, a mute that is not a UTC time as none */
export const parseNotify = (json: unknown): NotifyDial | undefined => {
  if (typeof json !== 'object' || json === null || Array.isArray(json))
    return undefined;
  const e: Record<string, unknown> = { ...json };
  const level = NOTIFY_LEVELS.find((l) => l === e.level);
  if (!level) return undefined;
  const mute = text(e.muteUntil);
  return mute !== null &&
    UTC_STAMP.test(mute) &&
    !Number.isNaN(Date.parse(mute))
    ? { level, muteUntil: mute }
    : { level };
};

/** The value at an issue's path; zod 4 issues no longer carry what was received */
const valueAt = (root: unknown, path: PropertyKey[]): unknown =>
  path.reduce<unknown>(
    (value, key) =>
      typeof value === 'object' && value !== null
        ? (value as Record<PropertyKey, unknown>)[key]
        : undefined,
    root
  );

/** The paths a view fails to parse at; `missing` when the field is absent rather than mistyped */
export const queueViewIssues = (v: unknown): ViewIssue[] => {
  const parsed = queueViewSchema.safeParse(v);
  if (parsed.success) return [];
  return parsed.error.issues.map((i) => ({
    path: i.path.join('.'),
    missing: i.code === 'invalid_type' && valueAt(v, i.path) === undefined
  }));
};
