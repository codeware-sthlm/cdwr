import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import {
  deviceChanged,
  openSettings,
  openStartHash,
  setControls,
  setSettingsOpener,
  store
} from '../../desk/src/desk/actions';
import { App } from '../../desk/src/desk/app';
import { STATES } from '../../desk/src/desk/constants';
import { PHONE } from '../../desk/src/desk/device';
import {
  type DeskState,
  createState,
  emptyControls
} from '../../desk/src/desk/state';
import type { QueueTreeNode } from '../../desk/src/desk/types';
import {
  detailsView,
  issue,
  refineDismissals,
  refinement,
  sentryIssue,
  sentryReport,
  ticketDesk
} from '../../desk/src/desk/view/fixtures';
import { type SuggestionCardRow, localDay } from '../../desk/src/supabase';
import {
  flyApp,
  payload,
  shared,
  tenant
} from '../../desk/src/tenants/fixtures';

import { type DeskCall, calls, chatTarget, chatThreads } from './chat-fixture';

import '../../desk/src/fonts.css';
import './harness.css';

/** A suggestion card on `day`, a ui card with both images unless `over` says otherwise */
const reelCard = (
  ticket: string,
  day: string,
  over: Partial<SuggestionCardRow> = {}
): SuggestionCardRow => ({
  ticket,
  reel_on: day,
  kind: 'ui',
  area: null,
  lane: 'desk',
  wild: false,
  title: ticket,
  why: 'Why it is worth doing.',
  before_path: `${day}/${ticket}-before.png`,
  after_path: `${day}/${ticket}-after.png`,
  diff: null,
  created_at: `${day}T06:00:00Z`,
  ...over
});

/** A title of 100+ characters, so a row truncates it in any list narrower than the title */
const longTitle = (ticket: string) =>
  `${ticket}: the tree rows overflow their list when a title runs long, so the column must follow the list's own width`;

/** A tree node with no position, gap or blocker unless `over` says otherwise */
const treeNode = (
  ticket: string,
  over: Partial<QueueTreeNode> = {}
): QueueTreeNode => ({
  ticket,
  title: longTitle(ticket),
  state: 'unstarted',
  label: null,
  pr: null,
  position: null,
  waiting: false,
  blockers: [],
  gaps: [],
  children: [],
  ...over
});

// The desk from fixture data, with no Linear or Supabase behind it: the filled desk with COD-3
// held by every part, so its pane is long, and enough tickets and sites for both lists to scroll
const filledDesk = (): DeskState => {
  const state = ticketDesk();
  // A long-titled root beside COD-10, four levels deep with several badges, that every tree view
  // lists: no position (Not queued), a started descendant with a PR (Active) and a gap (Gaps)
  const tree = state.data.runs?.qv?.tree;
  if (!tree) throw new Error('ticketDesk() has no queue tree to extend');
  tree.push(
    treeNode('COD-20', {
      children: [
        treeNode('COD-21', {
          state: 'started',
          label: 'agent:review',
          pr: 8,
          children: [
            treeNode('COD-22', {
              label: 'agent:needs-input',
              blockers: ['COD-9'],
              gaps: [{ kind: 'stale', candidate: false }],
              children: [treeNode('COD-23', { blockers: ['COD-9'] })]
            })
          ]
        })
      ]
    })
  );
  // Two tickets on the Not ready deck: COD-20 and a Sentry one
  if (state.data.runs?.qv) state.data.runs.qv.notReady = detailsView().notReady;
  state.data.buckets.set('unstarted', [
    ...(state.data.buckets.get('unstarted') ?? []),
    ...Array.from({ length: 60 }, (_, i) => issue(`COD-${100 + i}`))
  ]);
  state.data.activity?.rows.push(
    ...Array.from({ length: 60 }, (_, i) => ({
      when: '2026-10-29 09:00',
      ticket: `COD-${100 + i}`,
      actor: 'agent',
      change: `change ${i}`
    }))
  );
  // A Sentry ticket with its report, and a notice on a ticket
  state.data.buckets.set('unstarted', [
    ...(state.data.buckets.get('unstarted') ?? []),
    sentryIssue('COD-200', 'CMS-2Z')
  ]);
  state.details.set('COD-200', {
    steps: 0,
    done: 0,
    next: null,
    idea: null,
    sentry: sentryReport(),
    blockedBy: [],
    pr: null,
    prAt: null
  });
  // A ticket the agent works on, with its plan steps and a watched PR, for the In progress page
  state.data.buckets.set('started', [
    ...(state.data.buckets.get('started') ?? []),
    issue('COD-300', { labels: ['agent:working'] })
  ]);
  state.details.set('COD-300', {
    steps: 4,
    done: 1,
    next: 'View model',
    stepList: [
      { text: 'Plan', mark: 'done' },
      { text: 'View model', mark: 'now' },
      { text: 'Pages', mark: 'next' },
      { text: 'Routing', mark: 'next' }
    ],
    idea: null,
    sentry: null,
    blockedBy: [],
    pr: null,
    prAt: null
  });
  const watched = state.data.runs?.watches?.[0]?.watch as
    Record<string, unknown> | undefined;
  if (watched)
    watched['COD-300'] = {
      pr: 31,
      state: 'open',
      unresolved: 2,
      threads: 3,
      conflicting: false,
      mergeable: 'MERGEABLE',
      ci: 'PENDING',
      copilot: 'requested',
      draft: false,
      at: null
    };
  state.data.notices = [
    {
      id: 'n1',
      at: '2026-10-29T10:00:00',
      host: 'nuc',
      level: 'action',
      source: 'queue',
      ticket: 'COD-3',
      text: 'COD-3 waits on you',
      state: 'forwarded',
      forwarded_at: null,
      received_at: '2026-10-29T10:00:00'
    }
  ];
  // The suggestion reel: a ui and a code card today, an accepted one without a card, and the
  // discarded COD-51 from an earlier day. The images sit under /shots, which the harness does
  // not serve: a spec routes them, and a shot of the harness shows their alt text
  const today = localDay(new Date());
  state.data.ideas = [
    ...(state.data.ideas ?? []),
    issue('COD-52', { labels: ['agent:ready'] }),
    issue('COD-53')
  ];
  state.data.suggestionCards = {
    bucket: '/shots',
    rows: [
      reelCard('COD-50', today, {
        title: 'Group the reel by day',
        why: 'The list reads as one long column.\nA day heading splits it the way Håkan reviews it.'
      }),
      reelCard('COD-53', today, {
        kind: 'code',
        lane: 'code',
        wild: true,
        title: 'One helper for the bucket URL',
        why: 'Two places build the same URL by hand.',
        before_path: null,
        after_path: null,
        diff: '@@ -1,2 +1,2 @@\n-const url = `${base}/${path}`;\n+const url = shotUrl(base, path);'
      }),
      reelCard('COD-51', '2026-10-20', { title: 'A denser table' })
    ]
  };
  // The Done view's list, out of order, as Linear returns it
  state.data.done = {
    windows: 1,
    loading: false,
    issues: [
      issue('COD-90', { completedAt: '2026-10-20T09:00:00.000Z' }),
      issue('COD-92', { completedAt: '2026-10-28T09:00:00.000Z' }),
      issue('COD-91', {
        title: longTitle('COD-91'),
        completedAt: '2026-10-24T09:00:00.000Z'
      })
    ]
  };
  state.data.tenants = payload([
    tenant('acme'),
    // Unhealthy, so the Problems tab has a card
    tenant('broken', {
      apps: [
        flyApp('cdwr-cms-broken', 'cms', {
          health: { ok: false, status: 500, ms: 120 }
        })
      ]
    }),
    ...Array.from({ length: 30 }, (_, i) => tenant(`site${i}`)),
    shared()
  ]);
  state.data.refinement = refinement();
  state.data.dismissals = refineDismissals();
  // The deck's own rows have loaded, so the Not ready tab lists its cards
  state.data.deck = { later: [], pile: [] };
  // `?pile`: a Dismiss pile long enough to scroll, with reasons and ids that run past a phone's width
  if (new URLSearchParams(location.search).has('pile'))
    state.data.deck = {
      later: [],
      pile: Array.from({ length: 14 }, (_, i) => ({
        ticket: `COD-${9000 + i}-with-a-long-tail-id-that-keeps-going`,
        reason:
          i < 3
            ? `Superseded by ${'0123456789abcdef'.repeat(8)}`
            : `Superseded by the rewrite of the tenants-and-sites-and-gates-and-deploys-pipeline-${i}-https://example.com/a/very/long/path/that/never/breaks/on/its/own ${'and more words '.repeat(6)}`,
        at: '2026-10-29T10:00:00Z',
        actor: 'hakan'
      }))
    };
  // `?controls`: commands go to a stub that keeps what it was sent, for a spec to read
  if (new URLSearchParams(location.search).has('controls')) {
    const sent: unknown[] = [];
    Object.assign(window, { sentCommands: sent });
    // Platform commands go to the queue's host while its job runs in the container
    const { runs } = state.data;
    if (runs?.job)
      state.data.runs = {
        ...runs,
        job: { ...runs.job, host: 'container', rev: 'sha-abc1234' }
      };
    state.controls = emptyControls({
      supabaseUrl: 'https://fixture.supabase.co',
      controlToken: 'fixture',
      fetch: (_url, init) => {
        sent.push(JSON.parse(String(init?.body)));
        return Promise.resolve(
          Response.json({ id: sent.length, status: 'applied', note: null })
        );
      }
    });
  }
  return state;
};

// `?empty`: every list has loaded with nothing in it, so each page shows its empty state; the
// payloads with no empty form (runs, usage, review) stay unread and show their loading state
const emptyDesk = (): DeskState => {
  const state = createState();
  const activity = ticketDesk().data.activity;
  for (const s of STATES) state.data.buckets.set(s, []);
  Object.assign(state.data, {
    activity: activity && { ...activity, rows: [] },
    tenants: payload([]),
    guard: { holds: [], areas: [], record: [], suggestions: [] },
    closed: [],
    done: { windows: 1, issues: [], loading: false },
    ideas: [],
    suggestionCards: { rows: [], bucket: '/shots' },
    refinement: { latest: null, index: [], accepts: [] },
    hostMetrics: [],
    planUsage: [],
    usageHours: [],
    githubEvents: [],
    deployRuns: [],
    deployAppResults: [],
    sessions: [],
    deskCommands: [],
    snoozes: [],
    dismissals: [],
    notices: []
  } satisfies Partial<DeskState['data']>);
  return state;
};

Object.assign(
  store.state,
  new URLSearchParams(location.search).has('empty') ? emptyDesk() : filledDesk()
);

// The Chat page's threads. Its control target (so it can read and post through the fake
// functions) is only on with `?chat`, since a target also turns on the buttons of every other page
store.state.data.chatThreads = chatThreads;
declare global {
  interface Window {
    __deskCalls?: DeskCall[];
  }
}
window.__deskCalls = calls;
if (new URLSearchParams(location.search).has('chat')) setControls(chatTarget);

// Settings opens the sheet on placeholder values; nothing is verified or saved. `?notify` gives it a
// control token, so the Notifications tab reads and sets its matrix through the network (a spec stubs it)
const notifyToken = new URLSearchParams(location.search).has('notify');
setSettingsOpener(() =>
  openSettings({
    current: {
      linearKey: 'lin_api_fixture',
      supabaseUrl: 'https://fixture.supabase.co',
      supabaseAnonKey: 'fixture',
      controlToken: notifyToken ? 'fixture' : ''
    },
    verify: async () => [],
    onSaved: async () => undefined
  })
);

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing from the page');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
);
openStartHash();
// A resize across the phone breakpoint switches the pages on show without a reload, as in main.tsx
window.matchMedia(PHONE).addEventListener('change', deviceChanged);
