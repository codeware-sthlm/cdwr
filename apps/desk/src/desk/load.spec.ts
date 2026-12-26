import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAdapter } from '../data';
import type { Issue, IssueDetail } from '../linear';
import { SupabaseError, toRuns } from '../supabase';

import { createLoader, prAttachment } from './load';
import { createState } from './state';

const issue = (id: string, labels: string[] = []): Issue => ({
  id,
  title: id,
  priority: { value: 2 },
  status: 'x',
  statusType: 'started',
  labels,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  url: `https://linear.app/${id}`,
  completedAt: null,
  canceledAt: null,
  prReady: false
});

const detail: IssueDetail = {
  description: '',
  relations: { blockedBy: [] },
  attachments: []
};

const setup = (
  getIssue: (id: string) => Promise<IssueDetail>,
  started: Issue[] = [issue('COD-1', ['agent:ready'])]
) => {
  const linear = {
    listOpen: vi.fn(() =>
      Promise.resolve({
        triage: [],
        backlog: [],
        unstarted: [],
        started
      })
    ),
    listIdeas: vi.fn(() => Promise.resolve([])),
    listClosed: vi.fn(() => Promise.resolve([])),
    listClosedSentry: vi.fn(() => Promise.resolve([])),
    listDone: vi.fn((_windows: number) => Promise.resolve<Issue[]>([])),
    getIssue: vi.fn(getIssue),
    getIssueSummary: vi.fn(() => Promise.resolve(null)),
    listComments: vi.fn(() => Promise.resolve({ comments: [] }))
  };
  const supabase = {
    read: vi.fn(() =>
      Promise.resolve({
        runs: toRuns([], []),
        usage: {
          updated: '',
          windowDays: 30,
          total: 0,
          pricesDate: '',
          unpriced: [],
          models: [],
          days: [],
          tickets: []
        },
        activity: null
      })
    ),
    readHostMetrics: vi.fn(() => Promise.resolve([])),
    readPlanUsage: vi.fn(() => Promise.resolve([])),
    readUsageHours: vi.fn(() => Promise.resolve([])),
    readGithubEvents: vi.fn(() => Promise.resolve([])),
    readDeployRuns: vi.fn(() => Promise.resolve(null)),
    readDeployAppResults: vi.fn(() => Promise.resolve(null)),
    readSessions: vi.fn(() => Promise.resolve([])),
    readFlow: vi.fn(() =>
      Promise.resolve({ segments: [], waits: [], sessions: [] })
    ),
    readDeskCommands: vi.fn(() => Promise.resolve([])),
    readSnoozes: vi.fn(() => Promise.resolve([])),
    readReviews: vi.fn(() => Promise.resolve(null)),
    readDismissals: vi.fn(() => Promise.resolve([])),
    readGapDismissals: vi.fn(() => Promise.resolve([])),
    readDeskMarks: vi.fn(() => Promise.resolve([])),
    readChatThreads: vi.fn(() => Promise.resolve([])),
    readTenants: vi.fn(() => Promise.resolve({ rows: [], main: null })),
    readNotices: vi.fn(() => Promise.resolve([])),
    readGuard: vi.fn(() =>
      Promise.resolve({ holds: [], areas: [], record: [], suggestions: [] })
    ),
    readSuggestionCards: vi.fn(() => Promise.resolve({ rows: [], bucket: '' })),
    readRefinement: vi.fn(() =>
      Promise.resolve({ latest: null, index: [], accepts: [] })
    ),
    readDeck: vi.fn(() => Promise.resolve({ later: [], pile: [] })),
    subscribe: vi.fn(() => () => Promise.resolve())
  };
  const adapter = createAdapter({
    linear,
    supabase,
    events: { onFocus: () => () => undefined }
  });
  const state = createState();
  const render = vi.fn();
  const loader = createLoader({ adapter, state, render });
  return { adapter, linear, supabase, state, render, loader };
};

// Lets the watches answer and the details timer fire
const settle = () => vi.advanceTimersByTimeAsync(1000);

describe('createLoader', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads the details of the agent tickets', async () => {
    const { loader, state, render } = setup(() => Promise.resolve(detail));
    loader.watchAll();
    await settle();
    expect(state.details.has('COD-1')).toBe(true);
    expect(render).toHaveBeenCalled();
    loader.stop();
  });

  it('keeps the rows of the plan table in the details', async () => {
    const { loader, state } = setup(() =>
      Promise.resolve({
        ...detail,
        description:
          '| Step | Status |\n| - | - |\n| One | Done |\n| Two | Todo |'
      })
    );
    loader.watchAll();
    await settle();
    expect(state.details.get('COD-1')?.stepList).toEqual([
      { text: 'One', mark: 'done' },
      { text: 'Two', mark: 'next' }
    ]);
    loader.stop();
  });

  it('reads the newest comment the agent wrote on a ticket, and none when it wrote none', async () => {
    const { loader, state, linear } = setup(() => Promise.resolve(detail));
    linear.listComments.mockResolvedValueOnce({
      comments: [
        {
          body: '**Agent: plan**\nFirst',
          createdAt: '2026-10-01T10:00:00.000Z'
        },
        { body: 'A human reply', createdAt: '2026-10-01T11:00:00.000Z' },
        {
          body: '**Agent: PR ready**\nLast',
          createdAt: '2026-10-01T12:00:00.000Z'
        }
      ]
    });
    await loader.loadNote('COD-1');
    expect(state.agentNotes.get('COD-1')).toEqual({
      body: '**Agent: PR ready**\nLast',
      at: '2026-10-01T12:00:00.000Z'
    });
    await loader.loadNote('COD-2');
    expect(state.agentNotes.get('COD-2')).toBeNull();
    loader.stop();
  });

  it('keeps a failed comment read as an error, not as none', async () => {
    const { loader, state, linear } = setup(() => Promise.resolve(detail));
    linear.listComments.mockRejectedValueOnce(new Error('boom'));
    await loader.loadNote('COD-1');
    expect(state.agentNotes.has('COD-1')).toBe(false);
    expect(state.errors.has('note:COD-1')).toBe(true);
    loader.stop();
  });

  it('reads the Done list, showing the earlier one while a wider window loads', async () => {
    const { loader, state, linear, render } = setup(() =>
      Promise.resolve(detail)
    );
    linear.listDone.mockResolvedValueOnce([issue('COD-5')]);
    await loader.loadDone(1);
    expect(linear.listDone).toHaveBeenCalledWith(1);
    expect(state.data.done).toEqual({
      windows: 1,
      issues: [expect.objectContaining({ id: 'COD-5' })],
      loading: false
    });

    let answer: (issues: Issue[]) => void = () => undefined;
    linear.listDone.mockReturnValueOnce(
      new Promise<Issue[]>((resolve) => (answer = resolve))
    );
    const wider = loader.loadDone(2);
    expect(state.data.done).toMatchObject({ windows: 2, loading: true });
    expect(state.data.done?.issues).toHaveLength(1);
    expect(render).toHaveBeenCalled();
    answer([issue('COD-5'), issue('COD-4')]);
    await wider;
    expect(state.data.done).toMatchObject({ windows: 2, loading: false });
    expect(state.data.done?.issues).toHaveLength(2);
    loader.stop();
  });

  it('keeps a failed Done read as an error and clears it on the next', async () => {
    const { loader, state, linear } = setup(() => Promise.resolve(detail));
    linear.listDone.mockRejectedValueOnce(new Error('boom'));
    await loader.loadDone(1);
    expect(state.errors.get('list:done')).toMatchObject({ message: 'boom' });
    expect(state.data.done).toEqual({
      windows: 1,
      issues: null,
      loading: false
    });
    await loader.loadDone(1);
    expect(state.errors.has('list:done')).toBe(false);
    expect(state.data.done?.issues).toEqual([]);
    loader.stop();
  });

  it('drops a Done answer for a window that is no longer asked for, and one after stop', async () => {
    const { loader, state, linear } = setup(() => Promise.resolve(detail));
    let first: (issues: Issue[]) => void = () => undefined;
    linear.listDone.mockReturnValueOnce(
      new Promise<Issue[]>((resolve) => (first = resolve))
    );
    const old = loader.loadDone(1);
    linear.listDone.mockResolvedValueOnce([issue('COD-4')]);
    await loader.loadDone(2);
    first([issue('COD-5')]);
    await old;
    expect(state.data.done).toMatchObject({ windows: 2, loading: false });
    expect(state.data.done?.issues?.map((i) => i.id)).toEqual(['COD-4']);

    let late: (issues: Issue[]) => void = () => undefined;
    linear.listDone.mockReturnValueOnce(
      new Promise<Issue[]>((resolve) => (late = resolve))
    );
    const last = loader.loadDone(3);
    loader.stop();
    late([issue('COD-9')]);
    await last;
    // Stopping ends the wait, so the next loader may read it again
    expect(state.data.done).toMatchObject({ windows: 3, loading: false });
    expect(state.data.done?.issues?.map((i) => i.id)).toEqual(['COD-4']);
  });

  it('keeps the window of the list on screen when a wider read fails', async () => {
    const { loader, state, linear } = setup(() => Promise.resolve(detail));
    linear.listDone.mockResolvedValueOnce([issue('COD-4')]);
    await loader.loadDone(1);
    linear.listDone.mockRejectedValueOnce(new Error('down'));
    await loader.loadDone(2);
    expect(state.data.done).toMatchObject({ windows: 1, loading: false });
    expect(state.data.done?.issues?.map((i) => i.id)).toEqual(['COD-4']);
    expect(state.errors.has('list:done')).toBe(true);
    loader.stop();
  });

  it('reads the Done list again on refresh, only once it was asked for', async () => {
    const { loader, state, linear } = setup(() => Promise.resolve(detail));
    await loader.refresh();
    expect(linear.listDone).not.toHaveBeenCalled();
    await loader.loadDone(2);
    await loader.refresh();
    await settle();
    expect(linear.listDone).toHaveBeenCalledTimes(2);
    expect(linear.listDone).toHaveBeenLastCalledWith(2);
    expect(state.data.done?.windows).toBe(2);
    loader.stop();
  });

  it('reads the note of the Tickets page pane on refresh', async () => {
    const { loader, state, linear } = setup(() => Promise.resolve(detail));
    state.ui.ticketsTicket = 'COD-3';
    await loader.refresh();
    await settle();
    expect(linear.listComments).toHaveBeenCalledWith('COD-3');
    loader.stop();
  });

  it('reads a sentry ticket without an Agent label, and its report', async () => {
    const { loader, state, linear } = setup(
      () =>
        Promise.resolve({
          ...detail,
          description:
            '**Verdict: noise.** A bot.\n- Release r1, environment production, tenant not tagged',
          attachments: [
            {
              url: 'https://codeware.sentry.io/issues/9/',
              updatedAt: '2026-10-01T00:00:00.000Z'
            }
          ]
        }),
      [
        issue('COD-1', ['agent:ready']),
        issue('COD-7', ['sentry']),
        issue('COD-8')
      ]
    );
    loader.watchAll();
    await settle();
    expect(linear.getIssue).toHaveBeenCalledWith('COD-7');
    expect(linear.getIssue).not.toHaveBeenCalledWith('COD-8');
    expect(state.details.get('COD-7')?.sentry).toEqual({
      verdict: 'noise',
      release: 'r1',
      tenant: 'not tagged',
      url: 'https://codeware.sentry.io/issues/9/'
    });
    // A ticket without the sentry label has no report, whatever its description says
    expect(state.details.get('COD-1')?.sentry).toBeNull();
    loader.stop();
  });

  it('writes nothing once stopped, even for an answer on its way', async () => {
    let answer: (d: IssueDetail) => void = () => undefined;
    const { loader, state, render, linear } = setup(
      () => new Promise((resolve) => (answer = resolve))
    );
    loader.watchAll();
    await settle();
    expect(linear.getIssue).toHaveBeenCalledWith('COD-1');
    loader.stop();
    const renders = render.mock.calls.length;
    answer(detail);
    await settle();
    expect(state.details.size).toBe(0);
    expect(render).toHaveBeenCalledTimes(renders);
  });

  it('drops a failure that arrives after stop', async () => {
    let fail: (e: Error) => void = () => undefined;
    const { loader, state, render } = setup(
      () => new Promise((_resolve, reject) => (fail = reject))
    );
    loader.watchAll();
    await settle();
    loader.stop();
    const renders = render.mock.calls.length;
    fail(new Error('late'));
    await settle();
    expect(state.errors.has('detail:COD-1')).toBe(false);
    expect(render).toHaveBeenCalledTimes(renders);
  });

  it('ignores watch events after stop', async () => {
    const { loader, state, render, adapter } = setup(() =>
      Promise.resolve(detail)
    );
    loader.watchAll();
    await settle();
    loader.stop();
    state.data.buckets.clear();
    const renders = render.mock.calls.length;
    await adapter.invalidate('Linear');
    await settle();
    expect(state.data.buckets.size).toBe(0);
    expect(render).toHaveBeenCalledTimes(renders);
  });

  it('refresh after stop writes nothing', async () => {
    const { loader, state, render } = setup(() => Promise.resolve(detail));
    loader.watchAll();
    await settle();
    loader.stop();
    state.details.clear();
    const renders = render.mock.calls.length;
    await loader.refresh();
    expect(state.details.size).toBe(0);
    expect(render).toHaveBeenCalledTimes(renders);
  });

  it('keeps the plan and hourly usage rows, and drops them on a failure that cannot be trusted', async () => {
    const { loader, state, supabase, adapter } = setup(() =>
      Promise.resolve(detail)
    );
    loader.watchAll();
    await settle();
    expect(state.data.planUsage).toEqual([]);
    expect(state.data.usageHours).toEqual([]);
    expect(state.errors.has('planUsage')).toBe(false);

    supabase.readPlanUsage.mockRejectedValueOnce(
      new SupabaseError('bad_response', 'relation does not exist')
    );
    supabase.readUsageHours.mockRejectedValueOnce(
      new SupabaseError('network', 'offline')
    );
    await adapter.invalidate('Supabase');
    await settle();
    expect(state.data.planUsage).toBeNull();
    expect(state.errors.get('planUsage')?.code).toBe('bad_response');
    // A network failure keeps what is shown
    expect(state.data.usageHours).toEqual([]);
    expect(state.errors.get('usageHours')?.code).toBe('network');
    loader.stop();
  });

  it('drops the errors of tickets no longer requested on the next load', async () => {
    const { loader, state, adapter } = setup(() => Promise.resolve(detail));
    loader.watchAll();
    await settle();
    const failure = { code: 'network', message: 'x' };
    state.errors.set('detail:COD-9', failure);
    state.errors.set('handoffs:COD-9', failure);
    state.errors.set('reason:COD-9', failure);
    state.errors.set('runs', failure);
    await adapter.invalidate('Linear');
    await settle();
    expect([...state.errors.keys()]).toEqual(['runs']);
    loader.stop();
  });

  it('drops what a superseded load answers', async () => {
    let fail: (e: Error) => void = () => undefined;
    const { loader, state, adapter, linear } = setup(
      () => new Promise((_resolve, reject) => (fail = reject))
    );
    loader.watchAll();
    await settle();
    // COD-1 leaves the agent's tickets, so the next load no longer asks for it
    linear.listOpen.mockResolvedValue({
      triage: [],
      backlog: [],
      unstarted: [],
      started: [issue('COD-1')]
    });
    await adapter.invalidate('Linear');
    await settle();
    fail(new Error('late'));
    await settle();
    expect(state.errors.has('detail:COD-1')).toBe(false);
    loader.stop();
  });

  it('keeps the PR attachment and when Linear last synced it', async () => {
    const { loader, state } = setup(() =>
      Promise.resolve({
        ...detail,
        attachments: [
          {
            url: 'https://github.com/codeware-sthlm/cdwr/pull/42',
            updatedAt: '2026-11-02T10:00:00.000Z'
          }
        ]
      })
    );
    loader.watchAll();
    await settle();
    expect(state.details.get('COD-1')).toMatchObject({
      pr: 42,
      prAt: Date.parse('2026-11-02T10:00:00.000Z')
    });
    loader.stop();
  });

  it('refresh clears the errors of per-ticket requests', async () => {
    const { loader, state } = setup(() => Promise.resolve(detail));
    loader.watchAll();
    await settle();
    const failure = { code: 'network', message: 'x' };
    state.errors.set('detail:COD-9', failure);
    state.errors.set('handoffs:COD-9', failure);
    state.errors.set('reason:COD-9', failure);
    state.errors.set('other', failure);
    await loader.refresh();
    expect([...state.errors.keys()]).toEqual(['other']);
    loader.stop();
  });
});

describe('createLoader refresh and notes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('refresh drops the note errors and the cached notes, and reads the open pane again', async () => {
    const { loader, state, linear } = setup(() => Promise.resolve(detail));
    loader.watchAll();
    await settle();
    state.errors.set('note:COD-1', { code: 'network', message: 'x' });
    state.agentNotes.set('COD-1', null);
    state.agentNotes.set('COD-2', null);
    state.ui.queueTicket = 'COD-1';
    linear.listComments.mockClear();
    await loader.refresh();
    await settle();
    expect(state.errors.has('note:COD-1')).toBe(false);
    expect(state.agentNotes.has('COD-2')).toBe(false);
    expect(linear.listComments).toHaveBeenCalledTimes(1);
    expect(state.agentNotes.get('COD-1')).toBeNull();
    loader.stop();
  });

  it('refresh leaves the notes unread without an open pane', async () => {
    const { loader, state, linear } = setup(() => Promise.resolve(detail));
    state.agentNotes.set('COD-2', null);
    linear.listComments.mockClear();
    await loader.refresh();
    expect(state.agentNotes.size).toBe(0);
    expect(linear.listComments).not.toHaveBeenCalled();
    loader.stop();
  });
});

describe('prAttachment', () => {
  const at = '2026-11-02T10:00:00.000Z';

  it('takes the first cdwr PR and skips other links', () => {
    expect(
      prAttachment([
        { url: 'https://github.com/o/r/pull/9', updatedAt: at },
        { url: 'https://github.com/codeware-sthlm/cdwr/pull/7', updatedAt: at }
      ])
    ).toEqual({ pr: 7, at: Date.parse(at) });
  });

  it('has neither without a PR, and no time when it does not parse', () => {
    expect(prAttachment([])).toEqual({ pr: null, at: null });
    expect(
      prAttachment([
        { url: 'https://github.com/codeware-sthlm/cdwr/pull/7', updatedAt: '' }
      ])
    ).toEqual({ pr: 7, at: null });
  });
});
