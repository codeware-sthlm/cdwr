import { describe, expect, it } from 'vitest';

import {
  ESCAPE_TO,
  NO_TREE_FILTER,
  PAGES,
  PAGE_TARGET,
  QUEUE_TABS,
  SITES_TABS,
  type View,
  hashOfQueue,
  hashOfSites,
  hashOfView,
  onDesk,
  queueOf,
  sitesOf,
  treeFilterOf,
  viewOf,
  viewOfQueue
} from './state';

describe('viewOf', () => {
  it.each([
    ['/overview', 'overview'],
    ['/needs', 'needs'],
    ['/queue', 'queue'],
    ['/sites', 'sites'],
    ['/agent', 'agent'],
    ['/database', 'database'],
    ['/sentry', 'sentry'],
    ['/guard', 'guard'],
    ['/activity', 'activity'],
    ['/health', 'health'],
    ['/tree', 'tree']
  ] as const)('names %s from its page hash', (hash, view) => {
    expect(viewOf(hash)).toBe(view);
  });

  it.each([
    ['platform', 'sites'],
    ['tenants', 'sites'],
    ['health', 'health'],
    ['nuc', 'health'],
    ['tree', 'tree'],
    ['guard', 'guard']
  ] as const)('names %s from the older hash', (hash, view) => {
    expect(viewOf(hash)).toBe(view);
  });

  it('names nothing for anything else, which opens the Overview', () => {
    for (const hash of ['agent', 'scheduler', 'before', '/nope', '/', '', null])
      expect(viewOf(hash)).toBeNull();
  });
});

describe('hashOfView', () => {
  it('round-trips every view through the hash it writes', () => {
    for (const view of [...PAGES, 'health', 'tree'] as const)
      expect(view === 'overview' ? '' : viewOf(hashOfView(view))).toBe(
        view === 'overview' ? '' : view
      );
  });

  it('writes none for the Overview, and the bare names for health and the tree', () => {
    expect(hashOfView('overview')).toBe('');
    expect(hashOfView('health')).toBe('health');
    expect(hashOfView('tree')).toBe('tree');
    expect(hashOfView('sites')).toBe('/sites');
  });
});

describe('queueOf', () => {
  it.each([
    ['/needs', 'needs', null],
    ['/queue', 'all', null],
    ['tree', 'tree', null],
    ['/queue/needs', 'needs', null],
    ['/queue/next', 'next', null],
    ['/queue/flight', 'flight', null],
    ['/queue/handoffs', 'handoffs', null],
    ['/queue/all', 'all', null],
    ['/queue/tree', 'tree', null],
    ['/queue/ideas', 'ideas', null],
    ['/queue/all/COD-12', 'all', 'COD-12'],
    ['/queue/needs/COD-3', 'needs', 'COD-3'],
    ['/queue/next/cod-7', 'next', 'COD-7'],
    ['/queue/next/7', 'next', 'COD-7'],
    ['/queue/all/', 'all', null],
    ['/queue/all/nope', 'all', null]
  ] as const)('names %s as tab %s and ticket %s', (hash, tab, ticket) => {
    expect(queueOf(hash)).toEqual({ tab, ticket });
  });

  it('names nothing for anything else', () => {
    for (const hash of [
      '/queue/nope',
      '/queue/all/COD-1/more',
      'queue/all',
      '/sites',
      '/tree',
      '',
      null
    ])
      expect(queueOf(hash)).toBeNull();
  });
});

describe('hashOfQueue', () => {
  it('writes the two defaults short, and the rest in full', () => {
    expect(hashOfQueue({ tab: 'needs', ticket: null })).toBe('/needs');
    expect(hashOfQueue({ tab: 'all', ticket: null })).toBe('/queue');
    expect(hashOfQueue({ tab: 'next', ticket: null })).toBe('/queue/next');
    expect(hashOfQueue({ tab: 'tree', ticket: 'COD-4' })).toBe(
      '/queue/tree/COD-4'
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

describe('viewOfQueue', () => {
  it('lights Needs you for its tab and Queue for the others', () => {
    expect(viewOfQueue('needs')).toBe('needs');
    for (const tab of QUEUE_TABS.filter((t) => t !== 'needs'))
      expect(viewOfQueue(tab)).toBe('queue');
  });
});

describe('PAGE_TARGET', () => {
  it('maps the pages onto what draws them', () => {
    expect(PAGE_TARGET.needs).toEqual({ surface: 'queue', sheet: null });
    expect(PAGE_TARGET.activity).toEqual({
      surface: 'overview',
      sheet: 'activity'
    });
    expect(PAGE_TARGET.queue.surface).toBe('queue');
    expect(PAGE_TARGET.tree.surface).toBe('queue');
    expect(PAGE_TARGET.sites.surface).toBe('sites');
    expect(PAGE_TARGET.database.surface).toBe('platform');
    expect(PAGE_TARGET.agent.surface).toBe('agent');
  });

  it('opens a sheet only for the pages that are one', () => {
    const sheets = Object.entries(PAGE_TARGET)
      .filter(([, t]) => t.sheet !== null)
      .map(([view]) => view);
    expect(sheets).toEqual(['activity']);
  });
});

describe('onDesk and ESCAPE_TO', () => {
  it('draws the cards on the Overview, Agent and Sentry only', () => {
    const all: View[] = [...PAGES, 'health', 'tree'];
    const desk = all.filter(onDesk);
    expect(desk).toEqual(['overview', 'agent', 'sentry', 'activity']);
  });

  it('goes back from Agent health to Agent only; the Guard and the Queue stay put', () => {
    expect(ESCAPE_TO).toEqual({ health: 'agent' });
  });
});

describe('treeFilterOf', () => {
  it('reads the current shape', () => {
    const f = { closed: true, gaps: false, unqueued: true };
    expect(treeFilterOf(f)).toEqual(f);
  });

  it('migrates the old shape: All becomes Closed, Open nothing', () => {
    expect(treeFilterOf({ scope: 'all', gaps: true })).toEqual({
      closed: true,
      gaps: true,
      unqueued: false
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
    { closed: 1, gaps: true, unqueued: false }
  ])('rejects %j', (value) => {
    expect(treeFilterOf(value)).toBeNull();
  });
});
