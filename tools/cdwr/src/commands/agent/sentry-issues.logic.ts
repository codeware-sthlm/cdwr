import { z } from 'zod';

/** A Sentry short id, such as CMS-33: what reaches a path, a prompt and a file name */
export const SHORT_ID = /^[A-Z][A-Z0-9-]*$/;

export const MAX_FRAMES = 30;
export const MAX_TAGS = 40;
export const MAX_CONTEXT_LINES = 5;
export const MAX_EXCEPTIONS = 5;
export const MAX_TEXT = 500;
/** Past this the file drops the context lines, then the extra data, then all but the last frames */
export const MAX_FILE_BYTES = 200_000;
export const TRIMMED_FRAMES = 15;
export const MAX_EXTRA_KEYS = 30;
export const MAX_EXTRA_ITEMS = 30;
export const MAX_EXTRA_DEPTH = 5;
export const MAX_EXTRA_BYTES = 20_000;
/** Tags kept first, ahead of the rest in Sentry's order */
export const KEY_TAGS = [
  'tenant',
  'transaction',
  'url',
  'environment',
  'release',
  'level',
  'server_name',
  'runtime',
  'handled',
  'mechanism'
];
/** Releases dated this far either side of the first event count as near it */
export const RELEASE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The short ids of a comma separated list, each checked and listed once; refused whole on a bad one */
export function parseIds(value: string): string[] {
  const ids = value
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  const bad = ids.filter((id) => !SHORT_ID.test(id));
  if (bad.length > 0) {
    throw new Error(
      `Not a Sentry short id: ${bad.map((id) => JSON.stringify(id.slice(0, 40))).join(', ')}`
    );
  }
  if (ids.length === 0) throw new Error('No Sentry short id given');
  return [...new Set(ids)];
}

export const cut = (text: string): string =>
  text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;

const cutOrNull = (text: string | null | undefined): string | null =>
  text == null ? null : cut(text);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Arbitrary JSON bounded in keys, items, depth, string length and total size; what JSON cannot hold is dropped */
export function capExtra(value: unknown): unknown {
  const walk = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') return cut(v);
    if (typeof v === 'number' || typeof v === 'boolean' || v === null) return v;
    if (Array.isArray(v)) {
      if (depth > MAX_EXTRA_DEPTH) return '…';
      const items = v.slice(0, MAX_EXTRA_ITEMS).map((item) => {
        const kept = walk(item, depth + 1);
        return kept === undefined ? null : kept;
      });
      if (v.length > MAX_EXTRA_ITEMS) {
        items.push(`… ${v.length - MAX_EXTRA_ITEMS} more items`);
      }
      return items;
    }
    if (isRecord(v)) {
      if (depth > MAX_EXTRA_DEPTH) return '…';
      const entries = Object.entries(v);
      const out: Record<string, unknown> = {};
      for (const [key, item] of entries.slice(0, MAX_EXTRA_KEYS)) {
        const kept = walk(item, depth + 1);
        if (kept !== undefined) out[cut(key)] = kept;
      }
      if (entries.length > MAX_EXTRA_KEYS) {
        out['…'] = `${entries.length - MAX_EXTRA_KEYS} more keys`;
      }
      return out;
    }
    return undefined;
  };
  const capped = walk(value, 0);
  const bytes = Buffer.byteLength(JSON.stringify(capped) ?? '');
  return bytes > MAX_EXTRA_BYTES
    ? { '…': `extra data too large (${bytes} bytes)` }
    : capped;
}

// --- what Sentry answers, the fields kept ---

export const ShortIdSchema = z.object({
  group: z.object({
    id: z.string(),
    shortId: z.string(),
    title: z.string(),
    culprit: z.string().nullish(),
    level: z.string().nullish(),
    status: z.string().nullish(),
    substatus: z.string().nullish(),
    firstSeen: z.string().nullish(),
    lastSeen: z.string().nullish(),
    count: z.union([z.string(), z.number()]).nullish(),
    userCount: z.number().nullish(),
    permalink: z.string().nullish(),
    project: z.object({ slug: z.string() }).nullish()
  })
});

const FrameSchema = z.object({
  filename: z.string().nullish(),
  function: z.string().nullish(),
  module: z.string().nullish(),
  lineNo: z.number().nullish(),
  inApp: z.boolean().nullish(),
  context: z.array(z.tuple([z.number(), z.string().nullable()])).nullish()
});

const ExceptionSchema = z.object({
  values: z.array(
    z.object({
      type: z.string().nullish(),
      value: z.string().nullish(),
      stacktrace: z.object({ frames: z.array(FrameSchema) }).nullish()
    })
  )
});

export const EventSchema = z.object({
  eventID: z.string().nullish(),
  title: z.string().nullish(),
  message: z.string().nullish(),
  culprit: z.string().nullish(),
  platform: z.string().nullish(),
  dateCreated: z.string().nullish(),
  release: z.union([z.string(), z.object({ version: z.string() })]).nullish(),
  tags: z
    .array(z.object({ key: z.string(), value: z.string().nullish() }))
    .nullish(),
  entries: z.array(z.object({ type: z.string(), data: z.unknown() })).nullish(),
  /** The SDK's extra data; `contexts` is a separate field and stays ignored */
  context: z.unknown().optional()
});

export const ReleasesSchema = z.array(
  z.object({
    version: z.string(),
    dateCreated: z.string().nullish(),
    dateReleased: z.string().nullish(),
    projects: z.array(z.object({ slug: z.string() })).nullish()
  })
);

type Event = z.infer<typeof EventSchema>;
type Frame = z.infer<typeof FrameSchema>;
type Group = z.infer<typeof ShortIdSchema>['group'];
type Release = z.infer<typeof ReleasesSchema>[number];

// --- what the file holds ---

export interface FrameOut {
  filename: string | null;
  function: string | null;
  module: string | null;
  lineNo: number | null;
  inApp: boolean;
  context: Array<{ line: number; text: string }>;
}

export interface ExceptionOut {
  type: string | null;
  value: string | null;
  /** The last frames Sentry lists, the ones nearest the throw */
  frames: FrameOut[];
}

export interface IssueOut {
  id: string;
  shortId: string;
  title: string;
  culprit: string | null;
  level: string | null;
  status: string | null;
  /** Sentry's substatus of an unresolved issue: new, ongoing, regressed or escalating */
  substatus: string | null;
  firstSeen: string | null;
  lastSeen: string | null;
  count: number | null;
  userCount: number | null;
  permalink: string | null;
  project: string | null;
}

export interface EventOut {
  eventId: string | null;
  title: string | null;
  message: string | null;
  culprit: string | null;
  platform: string | null;
  level: string | null;
  release: string | null;
  environment: string | null;
  dateCreated: string | null;
  tags: Array<{ key: string; value: string }>;
  exceptions: ExceptionOut[];
  /** The event's extra data, set by our own code, capped, to be read as data */
  extra: Record<string, unknown> | null;
}

export interface ReleaseOut {
  version: string;
  dateCreated: string | null;
  dateReleased: string | null;
}

export type IssueResult =
  | {
      ok: true;
      issue: IssueOut;
      latestEvent: EventOut;
      releases: ReleaseOut[];
      /** Set when the releases could not be read: the status, never a body */
      releasesError?: string;
    }
  | { ok: false; error: string };

export interface IssuesFile {
  fetchedAt: string;
  /** Set when the file was cut down to stay under MAX_FILE_BYTES */
  trimmed?: true;
  org: string;
  issues: Record<string, IssueResult>;
}

export function issueOut(group: Group): IssueOut {
  const count = group.count == null ? null : Number(group.count);
  return {
    id: group.id,
    shortId: group.shortId,
    title: cut(group.title),
    culprit: cutOrNull(group.culprit),
    level: group.level ?? null,
    status: group.status ?? null,
    substatus: group.substatus ?? null,
    firstSeen: group.firstSeen ?? null,
    lastSeen: group.lastSeen ?? null,
    count: count !== null && Number.isFinite(count) ? count : null,
    userCount: group.userCount ?? null,
    permalink: group.permalink ?? null,
    project: group.project?.slug ?? null
  };
}

function frameOut(frame: Frame): FrameOut {
  const at = frame.lineNo ?? 0;
  // Context is kept for the app's own frames only
  const context = (frame.inApp === true ? (frame.context ?? []) : [])
    .flatMap(([line, text]) => (text == null ? [] : [{ line, text }]))
    // The lines nearest the failing one, kept in file order
    .sort((a, b) => Math.abs(a.line - at) - Math.abs(b.line - at))
    .slice(0, MAX_CONTEXT_LINES)
    .sort((a, b) => a.line - b.line)
    .map(({ line, text }) => ({ line, text: cut(text) }));
  return {
    filename: cutOrNull(frame.filename),
    function: cutOrNull(frame.function),
    module: cutOrNull(frame.module),
    lineNo: frame.lineNo ?? null,
    inApp: frame.inApp === true,
    context
  };
}

/** The exceptions of an event with their frames; an entry of another shape is skipped */
export function exceptionsOf(event: Event): ExceptionOut[] {
  const out: ExceptionOut[] = [];
  for (const entry of event.entries ?? []) {
    if (entry.type !== 'exception') continue;
    const parsed = ExceptionSchema.safeParse(entry.data);
    if (!parsed.success) continue;
    for (const value of parsed.data.values) {
      out.push({
        type: cutOrNull(value.type),
        value: cutOrNull(value.value),
        frames: (value.stacktrace?.frames ?? [])
          .slice(-MAX_FRAMES)
          .map(frameOut)
      });
    }
  }
  // Sentry lists the outermost exception last
  return out.slice(-MAX_EXCEPTIONS);
}

/** The key tags first, in KEY_TAGS order, then the rest in Sentry's order */
function keyTagsFirst<T extends { key: string }>(tags: T[]): T[] {
  const key = KEY_TAGS.flatMap((k) => tags.filter((t) => t.key === k));
  return [...key, ...tags.filter((t) => !KEY_TAGS.includes(t.key))];
}

export function eventOut(event: Event, group: Group): EventOut {
  const tags = (event.tags ?? []).flatMap((t) =>
    t.value == null ? [] : [{ key: cut(t.key), value: cut(t.value) }]
  );
  const tag = (key: string) => tags.find((t) => t.key === key)?.value ?? null;
  const release =
    typeof event.release === 'string'
      ? event.release
      : (event.release?.version ?? tag('release'));
  const extra = isRecord(event.context) ? capExtra(event.context) : null;
  return {
    eventId: event.eventID ?? null,
    title: cutOrNull(event.title),
    message: cutOrNull(event.message),
    culprit: cutOrNull(event.culprit),
    platform: event.platform ?? null,
    level: tag('level') ?? group.level ?? null,
    release: cutOrNull(release),
    environment: tag('environment'),
    dateCreated: event.dateCreated ?? null,
    tags: keyTagsFirst(tags).slice(0, MAX_TAGS),
    exceptions: exceptionsOf(event),
    extra: isRecord(extra) && Object.keys(extra).length > 0 ? extra : null
  };
}

const releaseTime = (r: Release): number =>
  Date.parse(r.dateReleased ?? r.dateCreated ?? '');

/** The issue's own project's releases dated within a day either side of its first event, oldest first; none when the project is unknown, since the read is org-wide */
export function releasesNear(
  releases: Release[],
  firstSeen: string | null,
  project: string | null
): ReleaseOut[] {
  const at = Date.parse(firstSeen ?? '');
  if (!Number.isFinite(at) || project === null) return [];
  return releases
    .filter((r) => (r.projects ?? []).some((p) => p.slug === project))
    .filter((r) => Math.abs(releaseTime(r) - at) <= RELEASE_WINDOW_MS)
    .sort((a, b) => releaseTime(a) - releaseTime(b))
    .map((r) => ({
      version: cut(r.version),
      dateCreated: r.dateCreated ?? null,
      dateReleased: r.dateReleased ?? null
    }));
}

/** What a failure says in the file: Sentry's status or shape line, nothing a body or a network error could carry */
export function failureText(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  return /^Sentry answered (\d{3}|an unexpected shape)$/.test(message)
    ? message
    : 'Sentry could not be read';
}

/** What an issue left out of an oversized file says */
export const TOO_LARGE = 'too large to hand over';

/** The file as written: compact, and cut down when over MAX_FILE_BYTES: the context lines, then the extra data, then the frames, then the largest issues, until it fits */
export function serializeFile(file: IssuesFile): string {
  const size = (f: IssuesFile) => JSON.stringify(f);
  const eachEvent = (f: IssuesFile, change: (e: EventOut) => EventOut) => ({
    ...f,
    trimmed: true as const,
    issues: Object.fromEntries(
      Object.entries(f.issues).map(([id, r]) => [
        id,
        r.ok ? { ...r, latestEvent: change(r.latestEvent) } : r
      ])
    )
  });
  const each = (f: IssuesFile, change: (e: ExceptionOut) => ExceptionOut) =>
    eachEvent(f, (e) => ({ ...e, exceptions: e.exceptions.map(change) }));
  let text = size(file);
  if (Buffer.byteLength(text) <= MAX_FILE_BYTES) return `${text}\n`;
  let next = each(file, (e) => ({
    ...e,
    frames: e.frames.map((f) => ({ ...f, context: [] }))
  }));
  text = size(next);
  if (Buffer.byteLength(text) > MAX_FILE_BYTES) {
    next = eachEvent(next, (e) => ({ ...e, extra: null }));
    text = size(next);
  }
  if (Buffer.byteLength(text) > MAX_FILE_BYTES) {
    next = each(next, (e) => ({
      ...e,
      frames: e.frames.slice(-TRIMMED_FRAMES)
    }));
    text = size(next);
  }
  // The last resort keeps the bound: the largest issues leave the file, each as a failure of its own
  while (Buffer.byteLength(text) > MAX_FILE_BYTES) {
    const largest = Object.entries(next.issues)
      .filter(([, r]) => r.ok)
      .sort(
        ([, a], [, b]) => JSON.stringify(b).length - JSON.stringify(a).length
      )[0];
    if (!largest) break;
    next = {
      ...next,
      issues: { ...next.issues, [largest[0]]: { ok: false, error: TOO_LARGE } }
    };
    text = size(next);
  }
  return `${text}\n`;
}

/** The one-line summary of a run, for --json */
export function summaryOf(
  file: IssuesFile,
  written: string
): { written: string; ok: string[]; failed: string[] } {
  const ids = Object.keys(file.issues);
  return {
    written,
    ok: ids.filter((id) => file.issues[id]?.ok),
    failed: ids.filter((id) => !file.issues[id]?.ok)
  };
}
