import { describe, expect, it } from 'vitest';

import {
  ESCAPE_TO,
  NO_TREE_FILTER,
  PAGES,
  PAGE_TARGET,
  type View,
  hashOfView,
  onDesk,
  treeFilterOf,
  viewOf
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

describe('PAGE_TARGET', () => {
  it('maps the pages onto what draws them', () => {
    expect(PAGE_TARGET.needs).toEqual({ surface: 'overview', sheet: 'before' });
    expect(PAGE_TARGET.activity).toEqual({
      surface: 'overview',
      sheet: 'activity'
    });
    expect(PAGE_TARGET.queue.surface).toBe('tree');
    expect(PAGE_TARGET.sites.surface).toBe('platform');
    expect(PAGE_TARGET.database.surface).toBe('platform');
    expect(PAGE_TARGET.agent.surface).toBe('agent');
  });

  it('opens a sheet only for the pages that are one', () => {
    const sheets = Object.entries(PAGE_TARGET)
      .filter(([, t]) => t.sheet !== null)
      .map(([view]) => view);
    expect(sheets).toEqual(['needs', 'activity']);
  });
});

describe('onDesk and ESCAPE_TO', () => {
  it('draws the cards on the Overview, Agent and Sentry only', () => {
    const all: View[] = [...PAGES, 'health', 'tree'];
    const desk = all.filter(onDesk);
    expect(desk).toEqual(['overview', 'needs', 'agent', 'sentry', 'activity']);
  });

  it('goes back from Agent health to Agent, and from the tree and the Guard to the Overview', () => {
    expect(ESCAPE_TO).toEqual({
      health: 'agent',
      tree: 'overview',
      guard: 'overview'
    });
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
