import { type Adapter, type DataFailure } from '../data';
import { IDEA_LABEL, type OpenStatusType, SENTRY_LABEL } from '../linear';
import type { NoticeRow } from '../supabase';

import { RETRACT, STATES } from './constants';
import { agentState, ideaVerdict, isSentry, openIssues } from './model';
import {
  answeredAt,
  byCreated,
  parseApplyList,
  parseHandoffs,
  parseIdea,
  parsePlan,
  parsePlanSteps,
  parseSentry
} from './parsers';
import type { DeskState } from './state';

const SERVER = 'Linear';
const DETAIL_DELAY = 150;
export const DETAIL_STALE_MS = 60000;
export const HANDOFF_STALE_MS = 30000;
export const REASON_STALE_MS = 600000;
export const DONE_STALE_MS = 300000;

export type LoaderOptions = {
  adapter: Adapter;
  state: DeskState;
  render: () => void;
  /** Called after the chat threads arrive, so the thread on show can read what its moved row says is new */
  onChatThreads?: () => void;
  /** Called with each payload of the live notices watch, for the Mac notifications */
  onNotices?: (rows: readonly NoticeRow[]) => void;
};

export type Loader = {
  /** Starts every watch; each answer lands in the state and renders */
  watchAll: () => void;
  /** Stops the loader: a pending details load is cancelled and every answer or event still on its way is dropped, so a replaced loader writes nothing more */
  stop: () => void;
  /** Drops the cached details and reads them again */
  refresh: () => Promise<void>;
  /** Reads the newest comment the agent wrote on a ticket, for its pane */
  loadNote: (ticket: string) => Promise<void>;
  /** Reads the Done tickets of the last `windows` Done windows, keeping the list on screen while it loads */
  loadDone: (windows: number) => Promise<void>;
};

const failure = (error: unknown): DataFailure =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  typeof error.code === 'string' &&
  'message' in error &&
  typeof error.message === 'string'
    ? 'resetAt' in error && typeof error.resetAt === 'number'
      ? { code: error.code, message: error.message, resetAt: error.resetAt }
      : { code: error.code, message: error.message }
    : { code: 'bad_response', message: String(error) };

/** The ticket's first cdwr PR attachment and when Linear last synced it, in ms */
export const prAttachment = (
  atts: readonly { url: string; updatedAt: string }[]
): { pr: number | null; at: number | null } => {
  for (const a of atts) {
    const n = a.url.match(
      /^https:\/\/github\.com\/codeware-sthlm\/cdwr\/pull\/(\d+)/
    )?.[1];
    if (n) {
      const at = Date.parse(a.updatedAt);
      return { pr: Number(n), at: Number.isNaN(at) ? null : at };
    }
  }
  return { pr: null, at: null };
};

export const createLoader = ({
  adapter,
  state,
  render,
  onChatThreads,
  onNotices
}: LoaderOptions): Loader => {
  let stopped = false;

  // Errors of per-ticket requests, for ids that are no longer asked for, would linger
  const dropErrors = (
    prefix: string,
    keep: ReadonlySet<string> = new Set()
  ) => {
    for (const key of [...state.errors.keys()])
      if (key.startsWith(prefix) && !keep.has(key.slice(prefix.length)))
        state.errors.delete(key);
  };

  // A newer load supersedes an older one: whatever the older one answers is dropped, so its
  // failures can't bring back errors the newer one pruned
  let generation = 0;
  const loadDetails = async (): Promise<void> => {
    const current = ++generation;
    const stale = (): boolean => stopped || current !== generation;
    const { ideas, runs } = state.data;
    // A sentry ticket is read too, for its verdict, whether or not it carries an Agent label
    const open = openIssues(state.data);
    const sentryIds = new Set(open.filter(isSentry).map((i) => i.id));
    const ids = new Set(
      open.filter((i) => agentState(i) || isSentry(i)).map((i) => i.id)
    );
    for (const i of ideas || [])
      if (ideaVerdict(i) === 'to decide') ids.add(i.id);
    const v = runs?.qv;
    if (v)
      for (const x of [
        ...v.next,
        ...v.parked,
        ...v.table.before,
        ...v.table.label,
        ...v.table.after
      ])
        // A Renovate item is `PR 754`, not an issue: the queue view already carries its title
        if (/^[A-Z]+-\d+$/.test(x.ticket)) ids.add(x.ticket);
    const handoffIds = v
      ? v.table.after.filter((x) => x.kind === 'handoffs').map((x) => x.ticket)
      : [];
    // The question and plan rows are read for the answer a person gave since
    const beforeIds = v ? v.table.before.map((x) => x.ticket) : [];
    const commentIds = [...new Set([...handoffIds, ...beforeIds])];
    // The discard word of a cancelled idea is its last comment, as the suggest-improvement skill reads it
    const cancelled = (ideas || []).filter((i) => i.statusType === 'canceled');
    dropErrors('detail:', ids);
    dropErrors('handoffs:', new Set(handoffIds));
    dropErrors('answered:', new Set(beforeIds));
    dropErrors('reason:', new Set(cancelled.map((i) => i.id)));
    await Promise.all(
      [...ids].map(async (id) => {
        try {
          const r = await adapter.callTool(
            SERVER,
            'get_issue',
            { id },
            { cache: { staleTime: DETAIL_STALE_MS } }
          );
          if (stale()) return;
          const p = r.payload;
          const { pr, at } = prAttachment(p.attachments);
          state.details.set(id, {
            ...parsePlan(p.description),
            stepList: parsePlanSteps(p.description),
            idea: parseIdea(p.description),
            sentry: sentryIds.has(id)
              ? parseSentry(p.description, p.attachments)
              : null,
            blockedBy: p.relations.blockedBy.map((b) => b.id),
            pr,
            prAt: at
          });
          state.errors.delete('detail:' + id);
        } catch (e) {
          if (stale()) return;
          state.errors.set('detail:' + id, failure(e));
        }
      })
    );
    if (stale()) return;
    await Promise.all(
      commentIds.map(async (id) => {
        const handoff = handoffIds.includes(id);
        const before = beforeIds.includes(id);
        try {
          const r = await adapter.callTool(
            SERVER,
            'list_comments',
            { issueId: id },
            { cache: { staleTime: HANDOFF_STALE_MS } }
          );
          if (stale()) return;
          if (handoff) {
            state.liveHandoffs.set(id, parseHandoffs(r.payload.comments));
            state.liveApply.set(id, parseApplyList(r.payload.comments));
            state.errors.delete('handoffs:' + id);
          }
          if (before) {
            state.answeredAt.set(id, answeredAt(r.payload.comments));
            state.errors.delete('answered:' + id);
          }
        } catch (e) {
          if (stale()) return;
          if (handoff) state.errors.set('handoffs:' + id, failure(e));
          if (before) {
            state.answeredAt.delete(id);
            state.errors.set('answered:' + id, failure(e));
          }
        }
      })
    );
    if (stale()) return;
    await Promise.all(
      cancelled
        .filter((i) => !state.ideaReasons.has(i.id))
        .map(async (i) => {
          try {
            const r = await adapter.callTool(
              SERVER,
              'list_comments',
              { issueId: i.id },
              { cache: { staleTime: REASON_STALE_MS } }
            );
            if (stale()) return;
            const lastComment = r.payload.comments
              .slice()
              .sort(byCreated)
              .pop();
            state.ideaReasons.set(
              i.id,
              lastComment
                ? lastComment.body.replace(/\s+/g, ' ').trim().slice(0, 80)
                : ''
            );
            state.errors.delete('reason:' + i.id);
          } catch (e) {
            if (stale()) return;
            state.errors.set('reason:' + i.id, failure(e));
          }
        })
    );
    if (stale()) return;
    render();
  };

  let detailTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleDetails = (): void => {
    clearTimeout(detailTimer);
    detailTimer = setTimeout(() => void loadDetails(), DETAIL_DELAY);
  };

  const watchAll = (): void => {
    for (const s of STATES) watchState(s);
    adapter.watchTool('Supabase', 'runs', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        const runs = ev.result.payload;
        // A view that does not parse keeps the last good one (only `qv`); the model flags it
        state.data.runs =
          runs?.viewInvalid && state.data.runs?.qv
            ? { ...runs, qv: state.data.runs.qv }
            : runs;
        state.errors.delete('runs');
        scheduleDetails();
      } else {
        state.errors.set('runs', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.runs = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'usage', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.usage = ev.result.payload;
        state.errors.delete('usage');
      } else {
        state.errors.set('usage', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.usage = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'activity', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.activity = ev.result.payload;
        state.errors.delete('activity');
      } else {
        state.errors.set('activity', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.activity = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'hostMetrics', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.hostMetrics = ev.result.payload;
        state.errors.delete('hostMetrics');
      } else {
        state.errors.set('hostMetrics', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.hostMetrics = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'planUsage', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.planUsage = ev.result.payload;
        state.errors.delete('planUsage');
      } else {
        state.errors.set('planUsage', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.planUsage = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'usageHours', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.usageHours = ev.result.payload;
        state.errors.delete('usageHours');
      } else {
        state.errors.set('usageHours', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.usageHours = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'githubEvents', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.githubEvents = ev.result.payload;
        state.errors.delete('githubEvents');
      } else {
        state.errors.set('githubEvents', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.githubEvents = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'deployRuns', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.deployRuns = ev.result.payload;
        state.errors.delete('deployRuns');
      } else {
        state.errors.set('deployRuns', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.deployRuns = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'deployAppResults', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.deployAppResults = ev.result.payload;
        state.errors.delete('deployAppResults');
      } else {
        state.errors.set('deployAppResults', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.deployAppResults = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'sessions', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.sessions = ev.result.payload;
        state.errors.delete('sessions');
      } else {
        state.errors.set('sessions', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.sessions = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'deskCommands', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.deskCommands = ev.result.payload;
        state.errors.delete('deskCommands');
      } else {
        state.errors.set('deskCommands', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.deskCommands = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'snoozes', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.snoozes = ev.result.payload;
        state.errors.delete('snoozes');
      } else {
        state.errors.set('snoozes', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.snoozes = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'reviews', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.reviews = ev.result.payload;
        state.errors.delete('reviews');
      } else {
        state.errors.set('reviews', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.reviews = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'dismissals', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.dismissals = ev.result.payload;
        state.errors.delete('dismissals');
      } else {
        state.errors.set('dismissals', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.dismissals = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'gapDismissals', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.gapDismissals = ev.result.payload;
        state.errors.delete('gapDismissals');
      } else {
        state.errors.set('gapDismissals', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.gapDismissals = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'deskMarks', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.deskMarks = ev.result.payload;
        state.errors.delete('deskMarks');
      } else {
        state.errors.set('deskMarks', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.deskMarks = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'chatThreads', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.chatThreads = ev.result.payload;
        state.errors.delete('chatThreads');
        render();
        onChatThreads?.();
      } else {
        state.errors.set('chatThreads', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.chatThreads = null;
        render();
      }
    });
    adapter.watchTool('Supabase', 'tenants', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.tenants = ev.result.payload;
        state.errors.delete('tenants');
      } else {
        state.errors.set('tenants', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.tenants = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'notices', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.notices = ev.result.payload;
        state.errors.delete('notices');
        onNotices?.(ev.result.payload);
      } else {
        state.errors.set('notices', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.notices = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'flow', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.flow = ev.result.payload;
        state.errors.delete('flow');
      } else {
        state.errors.set('flow', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.flow = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'guard', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.guard = ev.result.payload;
        state.errors.delete('guard');
      } else {
        state.errors.set('guard', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.guard = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'suggestionCards', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.suggestionCards = ev.result.payload;
        state.errors.delete('suggestionCards');
      } else {
        state.errors.set('suggestionCards', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.suggestionCards = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'refinement', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.refinement = ev.result.payload;
        state.errors.delete('refinement');
      } else {
        state.errors.set('refinement', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.refinement = null;
      }
      render();
    });
    adapter.watchTool('Supabase', 'deck', {}, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.deck = ev.result.payload;
        state.errors.delete('deck');
      } else {
        state.errors.set('deck', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.deck = null;
      }
      render();
    });
    adapter.watchTool(SERVER, 'list_issues', { label: IDEA_LABEL }, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.ideas = ev.result.payload.issues;
        state.errors.delete('ideas');
        render();
        scheduleDetails();
      } else {
        state.errors.set('ideas', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.ideas = null;
        render();
      }
    });
    adapter.watchTool(SERVER, 'list_issues', { label: SENTRY_LABEL }, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.closedSentry = ev.result.payload.issues;
        state.errors.delete('list:sentry');
      } else {
        state.errors.set('list:sentry', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.closedSentry = null;
      }
      render();
    });
    adapter.watchTool(SERVER, 'list_issues', { state: 'completed' }, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.closed = ev.result.payload.issues;
        state.errors.delete('list:completed');
        render();
      } else {
        state.errors.set('list:completed', ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.closed = null;
        render();
      }
    });
  };

  const watchState = (s: OpenStatusType): void => {
    adapter.watchTool(SERVER, 'list_issues', { state: s }, (ev) => {
      if (stopped) return;
      if (ev.type === 'data') {
        state.data.buckets.set(s, ev.result.payload.issues);
        state.data.storedAt = ev.result.cache.storedAt;
        state.errors.delete('list:' + s);
        render();
        scheduleDetails();
      } else {
        state.errors.set('list:' + s, ev.error);
        if (RETRACT.includes(ev.error.code)) state.data.buckets.delete(s);
        render();
      }
    });
  };

  const refresh = async (): Promise<void> => {
    try {
      await Promise.all([
        adapter.invalidate(SERVER),
        adapter.invalidate('Supabase')
      ]);
    } catch {
      // Whatever is cached is read again below
    }
    if (stopped) return;
    state.details.clear();
    state.liveHandoffs.clear();
    state.liveApply.clear();
    state.answeredAt.clear();
    state.ideaReasons.clear();
    dropErrors('detail:');
    dropErrors('handoffs:');
    dropErrors('answered:');
    dropErrors('reason:');
    // The pane of the open ticket reads its note again; the Cinema stage draws no pane
    dropErrors('note:');
    state.agentNotes.clear();
    for (const open of new Set([state.ui.queueTicket, state.ui.ticketsTicket]))
      if (open !== null) void loadNote(open);
    if (state.data.done !== null) void loadDone(state.data.done.windows);
    await loadDetails();
  };

  // Only the newest Done read may land: an older one, of any window, is dropped
  let doneSeq = 0;
  const loadDone = async (windows: number): Promise<void> => {
    const seq = ++doneSeq;
    const before = state.data.done;
    state.data.done = {
      windows,
      issues: before?.issues ?? null,
      loading: true
    };
    render();
    try {
      const r = await adapter.callTool(
        SERVER,
        'list_issues',
        { state: 'done', windows },
        { cache: { staleTime: DONE_STALE_MS } }
      );
      if (stopped || seq !== doneSeq) return;
      state.data.done = { windows, issues: r.payload.issues, loading: false };
      state.errors.delete('list:done');
    } catch (e) {
      if (stopped || seq !== doneSeq) return;
      // The list on screen keeps the window it was read for
      state.data.done = {
        windows: before?.issues ? before.windows : windows,
        issues: before?.issues ?? null,
        loading: false
      };
      state.errors.set('list:done', failure(e));
    }
    render();
  };

  const stop = (): void => {
    stopped = true;
    clearTimeout(detailTimer);
    // A Done read in flight is never answered now; the next loader reads it again
    if (state.data.done?.loading)
      state.data.done = { ...state.data.done, loading: false };
  };

  // A comment the agent wrote starts with its bold name, as `parseHandoffs` reads
  const loadNote = async (ticket: string): Promise<void> => {
    try {
      const r = await adapter.callTool(
        SERVER,
        'list_comments',
        { issueId: ticket },
        { cache: { staleTime: HANDOFF_STALE_MS } }
      );
      if (stopped) return;
      const newest = r.payload.comments
        .filter((c) => String(c.body || '').startsWith('**Agent'))
        .sort(byCreated)
        .pop();
      state.agentNotes.set(
        ticket,
        newest ? { body: newest.body, at: newest.createdAt } : null
      );
      state.errors.delete('note:' + ticket);
    } catch (e) {
      if (stopped) return;
      state.errors.set('note:' + ticket, failure(e));
    }
    render();
  };

  return { watchAll, refresh, stop, loadNote, loadDone };
};
