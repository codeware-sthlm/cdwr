import { describe, expect, it } from 'vitest';

import {
  ACTIVITY_TABS,
  AGENT_TABS,
  NO_TREE_FILTER,
  OLD_SHEET_IDS,
  PAGES,
  PAGE_DEVICE,
  PAGE_TARGET,
  QUEUE_TABS,
  SITES_TABS,
  activityOf,
  agentOf,
  cardHashOf,
  cinemaOf,
  counterpartOf,
  decideOf,
  guardOf,
  hashForDevice,
  hashOfActivity,
  hashOfAgent,
  hashOfCard,
  hashOfCinema,
  hashOfDecide,
  hashOfGuard,
  hashOfQueue,
  hashOfRefinement,
  hashOfSentry,
  hashOfSites,
  hashOfTickets,
  hashOfView,
  landingOf,
  pagesOn,
  progressItemOf,
  queueOf,
  redirectOf,
  refinementOf,
  sentryOf,
  showsPage,
  sitesOf,
  ticketsOf,
  treeFilterOf,
  viewOf,
  viewOfQueue
} from './state';

describe('progressItemOf', () => {
  it('reads the ticket of an In progress hash', () => {
    expect(progressItemOf('/progress?item=COD-9')).toBe('COD-9');
    expect(progressItemOf('/progress?item=9')).toBe('COD-9');
    expect(viewOf('/progress?item=COD-9')).toBe('progress');
  });

  it.each(['/progress', '/progress?item=nope', '/home?item=COD-1', undefined])(
    'reads nothing from %s',
    (hash) => {
      expect(progressItemOf(hash)).toBeNull();
    }
  );

  it('keeps the page the hash names when it has a query', () => {
    expect(viewOf('/progress?item=COD-123')).toBe('progress');
    expect(viewOf('/nope?item=COD-1')).toBeNull();
  });

  it.each(['/home', '/waiting', '/home?item=COD-1'])(
    'names no page for the removed %s',
    (hash) => {
      expect(viewOf(hash)).toBeNull();
    }
  );
});

describe('redirectOf: the phone pages that went', () => {
  it.each(['/home', '/home?item=nope', '/waiting', '/waiting/COD-6'])(
    'sends %s to the Overview',
    (hash) => {
      expect(redirectOf(hash)).toBe('');
      expect(hashForDevice(redirectOf(hash), 'phone')).toBe('');
      expect(hashForDevice(redirectOf(hash), 'desktop')).toBe('');
    }
  );

  it('opens the ticket a push links to in its pane on Tickets', () => {
    expect(redirectOf('/home?item=COD-12')).toBe('/tickets/COD-12');
    expect(redirectOf('/home?item=cod-12')).toBe('/tickets/COD-12');
    expect(redirectOf('/waiting?item=COD-6')).toBe('/tickets/COD-6');
  });

  it('sends the older Not ready page to Decide, with its card', () => {
    expect(redirectOf('/not-ready')).toBe('/decide');
    expect(redirectOf('/not-ready/COD-5')).toBe('/decide/COD-5');
    expect(redirectOf('/not-ready/cod-5')).toBe('/decide/cod-5');
  });

  it.each([
    '/homes',
    '/waitings',
    '/home-page',
    '/not-readys',
    '/queue/not-ready'
  ])('leaves %s alone', (hash) => {
    expect(redirectOf(hash)).toBe(hash);
  });
});

describe('viewOf', () => {
  it.each([
    ['/overview', 'overview'],
    ['/queue', 'queue'],
    ['/cinema', 'cinema'],
    ['/sites', 'sites'],
    ['/agent', 'agent'],
    ['/database', 'database'],
    ['/sentry', 'sentry'],
    ['/guard', 'guard'],
    ['/activity', 'activity'],
    ['/tickets', 'tickets'],
    ['/refinement', 'refinement']
  ] as const)('names %s from its page hash', (hash, view) => {
    expect(viewOf(hash)).toBe(view);
  });

  it.each([
    ['platform', 'sites'],
    ['tenants', 'sites'],
    ['guard', 'guard']
  ] as const)('names %s from the older hash', (hash, view) => {
    expect(viewOf(hash)).toBe(view);
  });

  it('names nothing for anything else, which opens the Overview; agentOf reads health and nuc', () => {
    for (const hash of [
      'agent',
      'scheduler',
      'before',
      'health',
      'nuc',
      '/health',
      'tree',
      '/queue/tree',
      '/nope',
      '/needs',
      '/',
      '',
      null
    ])
      expect(viewOf(hash)).toBeNull();
  });
});

describe('hashOfView', () => {
  it('round-trips every view through the hash it writes', () => {
    for (const view of PAGES)
      expect(view === 'overview' ? '' : viewOf(hashOfView(view))).toBe(
        view === 'overview' ? '' : view
      );
  });

  it('writes none for the Overview, and the page path for the rest', () => {
    expect(hashOfView('overview')).toBe('');
    expect(hashOfView('tickets')).toBe('/tickets');
    expect(hashOfView('sites')).toBe('/sites');
    expect(hashOfView('decide')).toBe('/decide');
  });
});

describe('queueOf', () => {
  it.each([
    ['/queue', 'all', null],
    ['/queue/needs', 'loops', null],
    ['/queue/table', 'table', null],
    ['/queue/board', 'board', null],
    ['/queue/board/COD-3', 'board', 'COD-3'],
    ['/queue/not-ready', 'not-ready', null],
    ['/queue/not-ready/COD-5', 'not-ready', 'COD-5'],
    ['/queue/prs', 'prs', null],
    ['/queue/next', 'table', null],
    ['/queue/flight', 'prs', null],
    ['/queue/next/COD-3', 'table', 'COD-3'],
    ['/queue/flight/COD-3', 'prs', 'COD-3'],
    ['/queue/loops', 'loops', null],
    ['/queue/loops/COD-3', 'loops', 'COD-3'],
    ['/queue/handoffs', 'loops', null],
    ['/queue/handoffs/COD-3', 'loops', 'COD-3'],
    ['/queue/all', 'all', null],
    ['/queue/all/COD-12', 'all', 'COD-12'],
    ['/queue/needs/COD-3', 'loops', 'COD-3'],
    ['/queue/table/cod-7', 'table', 'COD-7'],
    ['/queue/table/7', 'table', 'COD-7'],
    ['/queue/all/', 'all', null],
    ['/queue/all/nope', 'all', null]
  ] as const)('names %s as tab %s and ticket %s', (hash, tab, ticket) => {
    expect(queueOf(hash)).toEqual({ tab, ticket });
  });

  it('names nothing for anything else', () => {
    for (const hash of [
      '/queue/nope',
      '/queue/ideas',
      '/queue/ideas/COD-50',
      '/queue/all/COD-1/more',
      'queue/all',
      '/sites',
      '/tree',
      'tree',
      '/queue/tree',
      '/needs',
      '',
      null
    ])
      expect(queueOf(hash)).toBeNull();
  });
});

describe('hashOfQueue', () => {
  it('writes the default short, and the rest in full', () => {
    expect(hashOfQueue({ tab: 'loops', ticket: null })).toBe('/queue/loops');
    expect(hashOfQueue({ tab: 'all', ticket: null })).toBe('/queue');
    expect(hashOfQueue({ tab: 'table', ticket: null })).toBe('/queue/table');
    expect(hashOfQueue({ tab: 'prs', ticket: 'COD-4' })).toBe(
      '/queue/prs/COD-4'
    );
    expect(hashOfQueue({ tab: 'not-ready', ticket: 'COD-5' })).toBe(
      '/queue/not-ready/COD-5'
    );
  });

  it('round-trips every tab, with and without a pane', () => {
    for (const tab of QUEUE_TABS)
      for (const ticket of [null, 'COD-9'])
        expect(queueOf(hashOfQueue({ tab, ticket }))).toEqual({ tab, ticket });
  });
});

describe('sitesOf', () => {
  it.each([
    ['/sites', { tab: 'sites', key: null }],
    ['/sites/problems', { tab: 'problems', key: null }],
    ['/sites/deploys', { tab: 'deploys', key: null }],
    ['/sites/sites/codeware', { tab: 'sites', key: 'codeware' }],
    ['/sites/drift/_shared', { tab: 'drift', key: '_shared' }]
  ])('reads %s', (hash, target) => {
    expect(sitesOf(hash)).toEqual(target);
  });

  it.each([
    null,
    '',
    'sites',
    '/queue',
    '/sites/nope',
    '/sites/sites/',
    '/sites/sites/a/b',
    'platform',
    'tenants'
  ])('has no target in %j', (hash) => {
    expect(sitesOf(hash)).toBeNull();
  });
});

describe('hashOfSites', () => {
  it('writes the default tab short, and the rest in full', () => {
    expect(hashOfSites({ tab: 'sites', key: null })).toBe('/sites');
    expect(hashOfSites({ tab: 'previews', key: null })).toBe('/sites/previews');
    expect(hashOfSites({ tab: 'sites', key: 'acme' })).toBe(
      '/sites/sites/acme'
    );
  });

  it('round-trips every tab, with and without a pane', () => {
    for (const tab of SITES_TABS)
      for (const key of [null, 'acme'])
        expect(sitesOf(hashOfSites({ tab, key }))).toEqual({ tab, key });
  });
});

describe('agentOf', () => {
  it.each([
    ['/agent', { tab: 'session', id: null }],
    ['/agent/runs', { tab: 'runs', id: null }],
    ['/agent/hosts', { tab: 'hosts', id: null }],
    ['/agent/hosts/nuc', { tab: 'hosts', id: 'nuc' }],
    [
      '/agent/runs/2026-12-07T10%3A00%3A00Z',
      { tab: 'runs', id: '2026-12-07T10:00:00Z' }
    ],
    ['health', { tab: 'hosts', id: null }],
    ['nuc', { tab: 'hosts', id: null }],
    ['/health', { tab: 'hosts', id: null }]
  ])('reads %s', (hash, target) => {
    expect(agentOf(hash)).toEqual(target);
  });

  it.each([
    null,
    '',
    'agent',
    '/sites',
    '/agent/nope',
    '/agent/runs/',
    '/agent/runs/a/b',
    '/agent/runs/%E0'
  ])('has no target in %j', (hash) => {
    expect(agentOf(hash)).toBeNull();
  });
});

describe('hashOfAgent', () => {
  it('writes the default tab short, and the rest in full', () => {
    expect(hashOfAgent({ tab: 'session', id: null })).toBe('/agent');
    expect(hashOfAgent({ tab: 'plan', id: null })).toBe('/agent/plan');
    expect(hashOfAgent({ tab: 'hosts', id: 'nuc' })).toBe('/agent/hosts/nuc');
  });

  it('round-trips every tab, with and without a pane', () => {
    for (const tab of AGENT_TABS)
      for (const id of [null, 'nuc', '2026-12-07T10:00:00.000Z'])
        expect(agentOf(hashOfAgent({ tab, id }))).toEqual({ tab, id });
  });
});

describe('viewOfQueue', () => {
  it('lights Queue for every tab', () => {
    for (const tab of QUEUE_TABS) expect(viewOfQueue(tab)).toBe('queue');
  });
});

describe('PAGE_TARGET', () => {
  it('maps the pages onto what draws them', () => {
    expect(PAGE_TARGET.activity).toEqual({ surface: 'activity' });
    expect(PAGE_TARGET.queue.surface).toBe('queue');
    expect(PAGE_TARGET.tickets).toEqual({ surface: 'tickets' });
    expect(PAGE_TARGET.cinema.surface).toBe('cinema');
    expect(PAGE_TARGET.sites.surface).toBe('sites');
    expect(PAGE_TARGET.database.surface).toBe('database');
    expect(PAGE_TARGET.agent.surface).toBe('agent');
    expect(PAGE_TARGET.decide.surface).toBe('decide');
    expect(PAGE_TARGET.overview.surface).toBe('overview');
  });
});

describe('OLD_SHEET_IDS', () => {
  const ROUTES: [string, string][] = [
    ['before', ''],
    ['next', '/queue/table'],
    ['review', '/queue/prs'],
    ['after', '/queue/prs'],
    ['limit', '/queue/prs'],
    ['handoffs', '/queue/loops'],
    ['all', '/queue'],
    ['ideas', '/cinema'],
    ['tree', '/tickets'],
    ['session', '/agent'],
    ['scheduler', '/agent/scheduler'],
    ['runs', '/agent/runs'],
    ['timers', '/agent/timers'],
    ['plan', '/agent/plan'],
    ['shipped', '/agent/shipped'],
    ['effort', '/agent/effort'],
    ['spend', '/agent/effort'],
    ['ticketcost', '/agent/effort'],
    ['health', '/agent/hosts'],
    ['nuc', '/agent/hosts'],
    ['/health', '/agent/hosts'],
    ['activity', '/activity'],
    ['notices', '/activity/notices'],
    ['platform', '/sites'],
    ['tenants', '/sites'],
    ['guard', '/guard']
  ];

  it.each(ROUTES)('maps the old hash %s onto %s', (old, route) => {
    expect(OLD_SHEET_IDS.get(old)).toBe(route);
  });

  it('maps every old hash onto a route a page parser reads', () => {
    expect([...OLD_SHEET_IDS.keys()].sort()).toEqual(
      ROUTES.map(([old]) => old).sort()
    );
    // The empty route is the Overview, which a start hash with none opens
    for (const route of [...OLD_SHEET_IDS.values()].filter((r) => r !== ''))
      expect(
        queueOf(route) ??
          agentOf(route) ??
          activityOf(route) ??
          sitesOf(route) ??
          (guardOf(route) === undefined ? null : route) ??
          viewOf(route)
      ).not.toBeNull();
  });
});

describe('sentryOf and hashOfSentry', () => {
  it('round-trips the page and its pane', () => {
    expect(hashOfSentry(null)).toBe('/sentry');
    expect(hashOfSentry('COD-7')).toBe('/sentry/COD-7');
    expect(sentryOf('/sentry')).toBeNull();
    expect(sentryOf('/sentry/COD-7')).toBe('COD-7');
    expect(sentryOf('/sentry/cod-7')).toBe('COD-7');
  });

  it.each(['sentry', '/sentry/nope', '/sentries', '/guard', 7])(
    'is no Sentry hash for %j',
    (value) => {
      expect(sentryOf(value)).toBeUndefined();
    }
  );
});

describe('cinemaOf and hashOfCinema', () => {
  it('round-trips the page and a card', () => {
    expect(hashOfCinema(null)).toBe('/cinema');
    expect(hashOfCinema('COD-7')).toBe('/cinema/COD-7');
    expect(cinemaOf('/cinema')).toBeNull();
    expect(cinemaOf('/cinema/COD-7')).toBe('COD-7');
    expect(cinemaOf('/cinema/cod-7')).toBe('COD-7');
  });

  it.each([
    'cinema',
    '/cinema/nope',
    '/cinema/COD-7/more',
    '/queue/all',
    '/queue/ideas',
    '/sentry',
    7
  ])('is no Cinema hash for %j', (value) => {
    expect(cinemaOf(value)).toBeUndefined();
  });
});

describe('ticketsOf and hashOfTickets', () => {
  it('round-trips the page and a ticket', () => {
    expect(hashOfTickets(null)).toBe('/tickets');
    expect(hashOfTickets('COD-7')).toBe('/tickets/COD-7');
    expect(ticketsOf('/tickets')).toBeNull();
    expect(ticketsOf('/tickets/COD-7')).toBe('COD-7');
    expect(ticketsOf('/tickets/cod-7')).toBe('COD-7');
  });

  it.each([
    'tickets',
    '/tickets/nope',
    '/tickets/COD-7/more',
    '/queue/tree',
    '/cinema',
    7
  ])('is no Tickets hash for %j', (value) => {
    expect(ticketsOf(value)).toBeUndefined();
  });
});

describe('redirectOf', () => {
  it('maps an old sheet id onto its route', () => {
    expect(redirectOf('ideas')).toBe('/cinema');
    expect(redirectOf('next')).toBe('/queue/table');
  });

  it.each([
    ['/queue/ideas', '/cinema'],
    ['/queue/ideas/COD-50', '/cinema/COD-50'],
    ['/queue/ideas/cod-50', '/cinema/cod-50']
  ])('maps the older Suggestions tab hash %s onto %s', (old, route) => {
    expect(redirectOf(old)).toBe(route);
  });

  it.each([
    ['/queue/tree', '/tickets'],
    ['/queue/tree/COD-5', '/tickets/COD-5']
  ])('maps the older Tree tab hash %s onto %s', (old, route) => {
    expect(redirectOf(old)).toBe(route);
  });

  it.each([
    ['before', ''],
    ['/needs', ''],
    ['/queue/needs', ''],
    ['/queue/needs/COD-12', '/queue/loops/COD-12'],
    ['handoffs', '/queue/loops'],
    ['/queue/handoffs', '/queue/loops'],
    ['/queue/handoffs/COD-12', '/queue/loops/COD-12']
  ])('maps the older Needs you and Hand-offs hash %j onto %j', (old, route) => {
    expect(redirectOf(old)).toBe(route);
  });

  it('maps the bare older tree hash onto the Tickets page', () => {
    expect(redirectOf('tree')).toBe('/tickets');
  });

  it.each(['/queue/ideasx', '/queue/all', '/cinema/COD-7', ''])(
    'leaves %j as it is',
    (hash) => {
      expect(redirectOf(hash)).toBe(hash);
    }
  );
});

describe('guardOf and hashOfGuard', () => {
  it('round-trips the page and an area, encoded', () => {
    expect(hashOfGuard(null)).toBe('/guard');
    expect(hashOfGuard('ci workflows')).toBe('/guard/ci%20workflows');
    expect(guardOf('/guard/ci%20workflows')).toBe('ci workflows');
    expect(guardOf('/guard')).toBeNull();
  });

  it('opens the page for the older bare guard', () => {
    expect(guardOf('guard')).toBeNull();
  });

  it.each(['/guard/', '/guard/a/b', '/guard/%E0', '/guards', null])(
    'is no Guard hash for %j',
    (value) => {
      expect(guardOf(value)).toBeUndefined();
    }
  );
});

describe('activityOf and hashOfActivity', () => {
  it.each(ACTIVITY_TABS)(
    'round-trips the %s tab, with and without a pane',
    (tab) => {
      for (const ticket of [null, 'COD-12']) {
        const hash = hashOfActivity({ tab, ticket });
        expect(activityOf(hash)).toEqual({ tab, ticket });
      }
    }
  );

  it('writes the short hashes', () => {
    expect(hashOfActivity({ tab: 'activity', ticket: null })).toBe('/activity');
    expect(hashOfActivity({ tab: 'notices', ticket: null })).toBe(
      '/activity/notices'
    );
    expect(hashOfActivity({ tab: 'night', ticket: null })).toBe(
      '/activity/night'
    );
    expect(hashOfActivity({ tab: 'night', ticket: 'COD-7' })).toBe(
      '/activity/night/COD-7'
    );
  });

  it('reads the night hashes', () => {
    expect(activityOf('/activity/night')).toEqual({
      tab: 'night',
      ticket: null
    });
    expect(activityOf('/activity/night/COD-7')).toEqual({
      tab: 'night',
      ticket: 'COD-7'
    });
  });

  it('opens the older sheet hashes as tabs', () => {
    expect(activityOf('activity')).toEqual({ tab: 'activity', ticket: null });
    expect(activityOf('notices')).toEqual({ tab: 'notices', ticket: null });
  });

  it.each([
    '/activity/nope',
    '/activity/activity/x',
    '/activity/notices/COD-1/x'
  ])('rejects %j', (value) => {
    expect(activityOf(value)).toBeNull();
  });
});

describe('treeFilterOf', () => {
  it.each(['unqueued', 'active'])('reads the current shape: %s', (show) => {
    const f = { show, finished: true };
    expect(treeFilterOf(f)).toEqual(f);
  });

  it.each([
    [
      'Closed alone',
      { closed: true, gaps: false, unqueued: false },
      { show: 'open', finished: true }
    ],
    [
      'Gaps',
      { closed: false, gaps: true, unqueued: false },
      { show: 'gaps', finished: false }
    ],
    [
      'Not queued',
      { closed: false, gaps: false, unqueued: true },
      { show: 'unqueued', finished: false }
    ],
    [
      'Gaps winning over Not queued',
      { closed: true, gaps: true, unqueued: true },
      { show: 'gaps', finished: true }
    ]
  ])('migrates the three-toggle shape: %s', (_name, old, expected) => {
    expect(treeFilterOf(old)).toEqual(expected);
  });

  it('migrates the oldest shape: All becomes finished, Open nothing', () => {
    expect(treeFilterOf({ scope: 'all', gaps: true })).toEqual({
      show: 'gaps',
      finished: true
    });
    expect(treeFilterOf({ scope: 'open', gaps: false })).toEqual(
      NO_TREE_FILTER
    );
  });

  it.each([
    null,
    'open',
    {},
    { scope: 'weird', gaps: true },
    { closed: true, gaps: true },
    { closed: 1, gaps: true, unqueued: false },
    { show: 'all', finished: false },
    { show: 'open', finished: 'yes' },
    { show: 'open' }
  ])('rejects %j', (value) => {
    expect(treeFilterOf(value)).toBeNull();
  });
});

describe('pages per device', () => {
  it('shows the phone pages and the shared ones on the phone', () => {
    expect(pagesOn('phone')).toEqual([
      'overview',
      'decide',
      'pile',
      'platform',
      'progress',
      'chat',
      'tickets'
    ]);
  });

  it('shows the desktop pages and the shared ones on the desktop', () => {
    expect(pagesOn('desktop')).toEqual([
      'overview',
      'queue',
      'cinema',
      'chat',
      'tickets',
      'refinement',
      'sites',
      'agent',
      'database',
      'sentry',
      'guard',
      'activity'
    ]);
  });

  it('assigns every page to a device and lists each page on one or both', () => {
    expect(Object.keys(PAGE_DEVICE)).toEqual([...PAGES]);
    for (const page of PAGES) {
      expect(showsPage(page, 'phone') || showsPage(page, 'desktop')).toBe(true);
    }
  });

  it('lands on the Overview on both devices', () => {
    expect(landingOf('phone')).toBe('overview');
    expect(landingOf('desktop')).toBe('overview');
  });

  it('shows the Overview on both devices and Decide on the phone only', () => {
    expect(PAGE_DEVICE.overview).toBe('both');
    expect(PAGE_DEVICE.decide).toBe('phone');
  });

  it.each([
    ['decide', 'desktop', 'overview'],
    ['overview', 'phone', 'overview'],
    ['pile', 'desktop', 'overview'],
    ['queue', 'phone', 'overview'],
    ['agent', 'phone', 'overview'],
    ['guard', 'phone', 'overview'],
    ['chat', 'phone', 'chat'],
    ['tickets', 'desktop', 'tickets'],
    ['sites', 'phone', 'platform'],
    ['platform', 'desktop', 'sites'],
    ['progress', 'desktop', 'overview'],
    ['platform', 'phone', 'platform'],
    ['decide', 'phone', 'decide'],
    ['queue', 'desktop', 'queue']
  ] as const)('stands %s in for the %s as %s', (view, device, expected) => {
    expect(counterpartOf(view, device)).toBe(expected);
  });
});

describe('hashForDevice', () => {
  it.each(['phone', 'desktop'] as const)(
    'leaves the empty hash alone on the %s',
    (device) => {
      expect(hashForDevice('', device)).toBe('');
    }
  );

  it('keeps the Overview on both devices', () => {
    expect(hashForDevice('/overview', 'desktop')).toBe('/overview');
    expect(hashForDevice('/overview', 'phone')).toBe('/overview');
  });

  it.each(['/pile', '/progress', '/progress?item=COD-1'])(
    'sends %s to the landing page on the desktop',
    (hash) => {
      expect(hashForDevice(hash, 'desktop')).toBe('');
      expect(hashForDevice(hash, 'phone')).toBe(hash);
    }
  );

  it('swaps Decide and the Queue tab of Not ready between the devices', () => {
    expect(hashForDevice('/decide', 'desktop')).toBe('/queue/not-ready');
    expect(hashForDevice('/decide', 'phone')).toBe('/decide');
    expect(hashForDevice('/queue/not-ready', 'phone')).toBe('/decide');
    expect(hashForDevice('/queue/not-ready', 'desktop')).toBe(
      '/queue/not-ready'
    );
    expect(hashForDevice('/queue/not-ready/COD-5', 'phone')).toBe(
      '/decide/COD-5'
    );
  });

  it.each([
    ['/not-ready', '/queue/not-ready', '/decide'],
    ['/not-ready/COD-5', '/queue/not-ready/COD-5', '/decide/COD-5']
  ])(
    'sends the older %s to Decide on the phone and to the Queue tab on the desktop',
    (old, desktop, phone) => {
      expect(hashForDevice(redirectOf(old), 'desktop')).toBe(desktop);
      expect(hashForDevice(redirectOf(old), 'phone')).toBe(phone);
    }
  );

  it('swaps Platform and Sites between the devices', () => {
    expect(hashForDevice('/sites', 'phone')).toBe('/platform');
    expect(hashForDevice('/sites/problems', 'phone')).toBe('/platform');
    expect(hashForDevice('/platform', 'desktop')).toBe('/sites');
    expect(hashForDevice('/platform', 'phone')).toBe('/platform');
    expect(hashForDevice('/sites/problems', 'desktop')).toBe('/sites/problems');
  });

  it.each(['/queue', '/agent/runs', '/guard'])(
    'sends the desktop page %s to the Overview on the phone',
    (hash) => {
      expect(hashForDevice(hash, 'phone')).toBe('');
      expect(hashForDevice(hash, 'desktop')).toBe(hash);
    }
  );

  it.each([
    '/queue/prs/COD-12',
    '/activity/notices/COD-12',
    '/sentry/COD-12',
    '/refinement/COD-12',
    '/cinema/COD-12',
    'ticket/COD-12'
  ])('opens the ticket of %s on Tickets on the phone', (hash) => {
    expect(hashForDevice(hash, 'phone')).toBe('/tickets/COD-12');
    expect(hashForDevice(hash, 'desktop')).toBe(hash);
  });

  it.each(['/tickets/COD-12', '/chat'])(
    'leaves the shared page %s alone on both devices',
    (hash) => {
      expect(hashForDevice(hash, 'phone')).toBe(hash);
      expect(hashForDevice(hash, 'desktop')).toBe(hash);
    }
  );
});

describe('decideOf and hashOfDecide', () => {
  it('round-trips the page and a ticket', () => {
    expect(hashOfDecide(null)).toBe('/decide');
    expect(hashOfDecide('COD-5')).toBe('/decide/COD-5');
    expect(decideOf('/decide/COD-5')).toBe('COD-5');
    expect(decideOf('/decide/cod-5')).toBe('COD-5');
    expect(decideOf('/decide')).toBeNull();
  });

  it.each([
    '/decide/',
    '/decide/x',
    '/decide/COD-5/more',
    '/decides',
    'decide',
    '/not-ready/COD-5',
    null
  ])('is no Decide hash for %j', (value) => {
    expect(decideOf(value)).toBeUndefined();
  });

  it('opens the ticket on the Queue Not ready tab on the desktop, and stays on the phone', () => {
    expect(hashForDevice('/decide/COD-5', 'phone')).toBe('/decide/COD-5');
    expect(hashForDevice('/decide/COD-5', 'desktop')).toBe(
      '/queue/not-ready/COD-5'
    );
  });
});

describe('cardHashOf and hashOfCard', () => {
  it.each([
    ['cinema', cinemaOf, hashOfCinema],
    ['decide', decideOf, hashOfDecide]
  ])(
    'parses and writes the %s hash through one factory',
    (root, read, hash) => {
      expect(hashOfCard(root, null)).toBe(`/${root}`);
      expect(hashOfCard(root, 'COD-5')).toBe(`/${root}/COD-5`);
      expect(hash('COD-5')).toBe(hashOfCard(root, 'COD-5'));
      expect(read(`/${root}`)).toBeNull();
      expect(read(`/${root}/COD-5`)).toBe('COD-5');
      expect(read(`/${root}/cod-5`)).toBe('COD-5');
      expect(read(`/${root}/x`)).toBeUndefined();
      expect(read(`/${root}/COD-5/more`)).toBeUndefined();
      expect(read(`/${root}s`)).toBeUndefined();
    }
  );

  it('reads no hash of another root', () => {
    expect(cardHashOf('cinema')('/decide/COD-5')).toBeUndefined();
    expect(cardHashOf('decide')('/cinema/COD-5')).toBeUndefined();
    expect(cardHashOf('cinema')(null)).toBeUndefined();
  });
});

describe('refinementOf and hashOfRefinement', () => {
  it('round-trips the page and a ticket', () => {
    expect(hashOfRefinement(null)).toBe('/refinement');
    expect(hashOfRefinement('COD-3')).toBe('/refinement/COD-3');
    expect(refinementOf('/refinement/COD-3')).toBe('COD-3');
    expect(refinementOf('/refinement/cod-3')).toBe('COD-3');
    expect(refinementOf('/refinement')).toBeNull();
  });

  it.each([
    '/refinement/',
    '/refinement/x',
    '/refinement/COD-3/COD-4',
    '/refinements',
    'refinement',
    null
  ])('is no Refinement hash for %j', (value) => {
    expect(refinementOf(value)).toBeUndefined();
  });
});
