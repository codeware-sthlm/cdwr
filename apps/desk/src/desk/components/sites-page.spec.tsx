// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  NOW,
  flyApp,
  freshIssue,
  minutesAgo,
  payload,
  sentry,
  shared,
  tenant,
  topIssue
} from '../../tenants/fixtures';
import { tenantsView } from '../../tenants/status';
import type { SentryClosed, SentryRow } from '../model';
import { type DeskState, type SitesTab, createState } from '../state';
import { deployRun } from '../view/fixtures';
import type { Motion } from '../view/overview';

import { stubDom } from './dom-stubs';
import { HIDE_BELOW } from './hide-below';
import { SitesPage, sitesColumns } from './sites-page';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const down = tenant('zed', {
  apps: [
    flyApp('cdwr-cms-zed', 'cms', {
      health: { ok: false, status: 503, ms: 90 }
    }),
    flyApp('cdwr-headless-zed', 'headless')
  ],
  changed_at: {
    status: minutesAgo(30),
    problems: { 'zed:down:cdwr-cms-zed': minutesAgo(20) }
  }
});

const deploy: Motion = {
  kind: 'deploy',
  label: 'Deploying a164f2a',
  since: NOW.getTime() - 100_000,
  sha: 'a164f2a'
};

const desk = (
  tab: SitesTab = 'sites',
  key: string | null = null
): DeskState => {
  const s = createState();
  s.data.tenants = payload([tenant('acme'), down, shared()]);
  s.data.deployRuns = [
    deployRun(
      5,
      {
        run_id: 12,
        status: 'completed',
        conclusion: 'success',
        started_at: minutesAgo(8),
        updated_at: minutesAgo(5)
      },
      NOW
    )
  ];
  s.ui.sitesTab = tab;
  s.ui.sitesKey = key;
  return s;
};

const mount = (
  s: DeskState,
  motions: Motion[] = [],
  pane = false,
  tickets: SentryRow[] = [],
  closed: SentryClosed[] = []
) => {
  const on = {
    onTab: vi.fn(),
    onSelect: vi.fn(),
    onPress: vi.fn(),
    onTriage: vi.fn(),
    onCopy: vi.fn()
  };
  const utils = render(
    <SitesPage
      state={s}
      tenants={tenantsView(s.data.tenants, NOW)}
      now={NOW}
      motions={motions}
      sentry={tickets}
      sentryClosed={closed}
      {...on}
      pane={pane ? <aside aria-label="Pane">pane</aside> : null}
    />
  );
  return { ...utils, ...on };
};

const rowOf = (c: HTMLElement, key: string) =>
  c.querySelector<HTMLElement>(`tr[data-site="${key}"]`);

describe('SitesPage tabs', () => {
  it('names a tab panel from the selected tab', () => {
    mount(desk('problems'));
    const id = screen
      .getByRole('tab', { selected: true })
      .getAttribute('aria-controls');
    expect(document.getElementById(id ?? '')?.getAttribute('role')).toBe(
      'tabpanel'
    );
  });

  it('has a tab per view with counts, the current one selected', () => {
    mount(desk('problems'));
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('data-tab'))).toEqual([
      'sites',
      'problems',
      'drift',
      'deploys',
      'previews'
    ]);
    expect(tabs[0].textContent).toBe('Sites3');
    expect(tabs[1].textContent).toBe('Problems1');
    expect(tabs[3].textContent).toBe('Deploys');
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
  });

  it('asks for a tab on its trigger', () => {
    const { onTab } = mount(desk());
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Deploys/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Deploys/ }));
    expect(onTab).toHaveBeenCalledWith('deploys');
  });
});

describe('SitesPage sites table', () => {
  it('draws a row per site with its state', () => {
    const { container } = mount(desk());
    expect(
      [...container.querySelectorAll('tr[data-site]')].map((r) =>
        r.getAttribute('data-site')
      )
    ).toEqual(['acme', 'zed', '_shared']);
    const stateOf = (key: string) =>
      rowOf(container, key)
        ?.querySelector('[data-site-state]')
        ?.getAttribute('data-site-state');
    expect(stateOf('acme')).toBe('up');
    expect(stateOf('zed')).toBe('down');
  });

  it('says why a degraded site is degraded, truncated, with the full text on hover', () => {
    const spike = tenant('spike', {
      sentry: sentry({
        count24h: 40,
        open24h: 40,
        count7d: 46,
        top: topIssue(),
        fresh: [freshIssue()]
      }),
      changed_at: {
        status: minutesAgo(30),
        problems: { 'spike:errors': minutesAgo(20) }
      }
    });
    const s = desk();
    s.data.tenants = payload([tenant('acme'), spike, shared()]);
    const { container } = mount(s);
    const why = rowOf(container, 'spike')?.querySelector<HTMLElement>(
      '[data-site-why]'
    );
    expect(why?.textContent).toBe('Error spike: 40 open in 24 hours');
    expect(why?.className).toContain('truncate');
    expect(why?.getAttribute('title')).toContain(
      'Error spike: 40 open in 24 hours · '
    );
    expect(
      rowOf(container, 'acme')?.querySelector('[data-site-why]')
    ).toBeNull();
  });

  it('hides the apps and the edge columns by the width of the list, never Health', () => {
    const { container } = mount(desk());
    const head = (name: string) =>
      [...container.querySelectorAll('thead th')].find(
        (h) => h.textContent === name
      );
    const columns = sitesColumns(new Date());
    expect(columns.map((c) => [c.label, c.hideBelow])).toEqual([
      ['Site', undefined],
      ['State', undefined],
      ['cms', '4xl'],
      ['headless', '4xl'],
      ['Version', undefined],
      ['Cert', '3xl'],
      ['Gate', '3xl'],
      ['Health', undefined],
      ['Mail', '4xl']
    ]);
    for (const c of columns) {
      const hidden = c.hideBelow ? HIDE_BELOW[c.hideBelow] : null;
      const className = head(String(c.label))?.className ?? '';
      if (hidden) expect(className).toContain(hidden);
      else expect(className).not.toMatch(/hidden/);
    }
  });

  it('shows a site in motion as updating, with a turning mark', () => {
    const { container } = mount(desk(), [deploy]);
    const row = rowOf(container, 'acme') as HTMLElement;
    expect(within(row).getAllByText('updating').length).toBeGreaterThan(0);
    expect(row.querySelector('svg.motion-safe\\:animate-spin')).not.toBeNull();
    expect(screen.getByText('1 change in motion')).toBeTruthy();
  });

  it('selects on a click and on Enter, not on a key inside', () => {
    const { container, onSelect } = mount(desk());
    const row = rowOf(container, 'acme') as HTMLElement;
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenCalledWith('acme');
  });

  it('marks the selected row and hides the table on a narrow screen when a pane is open', () => {
    const { container } = mount(desk('sites', 'acme'), [], true);
    expect(rowOf(container, 'acme')?.getAttribute('aria-current')).toBe('true');
    expect(screen.getByLabelText('Pane')).toBeTruthy();
    expect(container.firstElementChild?.firstElementChild?.className).toContain(
      'max-xl:hidden'
    );
  });

  it('says so while loading and when the NUC wrote nothing', () => {
    const s = desk();
    s.data.tenants = null;
    mount(s);
    expect(screen.getByText('Loading…')).toBeTruthy();
    cleanup();
    const e = desk();
    e.data.tenants = { rows: [], main: null };
    mount(e);
    expect(screen.getByText('No platform data yet')).toBeTruthy();
  });

  it('shows no tab count and no empty message before the first read', () => {
    const s = desk();
    s.data.tenants = null;
    const { container } = mount(s);
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(container.querySelectorAll('[data-tab] span')).toHaveLength(0);
    expect(screen.queryByText('No site is recorded yet')).toBeNull();
    expect(screen.queryByText('No platform data yet')).toBeNull();
  });
});

describe('SitesPage freshness line', () => {
  it('keeps the age out of a live region, announcing only the stale warning', () => {
    const { container } = mount(desk());
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(screen.getByText(/last written/)).toBeTruthy();
    cleanup();
    const s = desk();
    s.data.tenants = payload([
      tenant('acme', { at: minutesAgo(60) }),
      shared({ at: minutesAgo(60) })
    ]);
    const stale = mount(s);
    const live = stale.container.querySelector('[role="status"]');
    expect(live?.textContent).toMatch(/NUC may be down/);
  });
});

describe('SitesPage other tabs', () => {
  it('lists the problems with what to do', () => {
    mount(desk('problems'));
    expect(screen.getByText('cdwr-cms-zed is down')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ZED' })).toBeTruthy();
  });

  it('opens the site of a problem', () => {
    const { onSelect } = mount(desk('problems'));
    fireEvent.click(screen.getByRole('button', { name: 'ZED' }));
    expect(onSelect).toHaveBeenCalledWith('zed');
  });

  it('says no drift when the sweep found none', () => {
    mount(desk('drift'));
    expect(screen.getByText('The last sweep found no drift')).toBeTruthy();
  });

  it('lists the deploys', () => {
    const { container } = mount(desk('deploys'));
    const row = container.querySelector('tr[data-run="12"]') as HTMLElement;
    expect(within(row).getByText('success')).toBeTruthy();
    expect(within(row).getByText('0123456')).toBeTruthy();
  });

  it('selects a deploy run by its key on a click and on Enter', () => {
    const { container, onSelect } = mount(desk('deploys'));
    const row = container.querySelector('tr[data-run="12"]') as HTMLElement;
    expect(row.id).toBe('sites-row-12-1');
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith('12-1');
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('marks the selected deploy run', () => {
    const { container } = mount(desk('deploys', '12-1'));
    const row = container.querySelector('tr[data-run="12"]') as HTMLElement;
    expect(row.getAttribute('aria-current')).toBe('true');
  });

  it('marks a rerun as selected when the key names its older attempt', () => {
    const s = desk('deploys', '12-1');
    s.data.deployRuns = (s.data.deployRuns ?? []).map((r) => ({
      ...r,
      run_attempt: 2
    }));
    const { container } = mount(s);
    const row = container.querySelector('tr[data-run="12"]') as HTMLElement;
    expect(row.getAttribute('aria-current')).toBe('true');
  });

  it('waits for the deploy runs', () => {
    const s = desk('deploys');
    s.data.deployRuns = null;
    mount(s);
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('says no preview app is running', () => {
    mount(desk('previews'));
    expect(screen.getByText('No preview app')).toBeTruthy();
    expect(screen.getByText('No preview app is running.')).toBeTruthy();
  });

  it('says the previews could not be read instead of none running', () => {
    const s = desk('previews');
    s.data.tenants = payload([
      tenant('acme'),
      shared({ errors: { previews: 'cdwr-cms-pr-1: out of time' } })
    ]);
    mount(s);
    expect(screen.getByText('Previews not read')).toBeTruthy();
    expect(screen.queryByText('No preview app is running.')).toBeNull();
  });

  it('marks a partial list as incomplete above the table', () => {
    const s = desk('previews');
    s.data.tenants = payload([
      tenant('acme'),
      shared({
        apps: [
          flyApp('cdwr-cms', 'cms'),
          flyApp('cdwr-cms-pr-7', 'cms', { preview: 7 })
        ],
        errors: { previews: 'cdwr-cms-pr-8: out of time' }
      })
    ]);
    mount(s);
    expect(screen.getByRole('status').textContent).toContain(
      'cdwr-cms-pr-8: out of time'
    );
    expect(
      document.querySelector('[data-preview="cdwr-cms-pr-7"]')
    ).toBeTruthy();
  });
});

describe('SitesPage problems and Sentry tickets', () => {
  const issue: SentryRow = {
    id: 'COD-9',
    title: 'CMS-12 TypeError',
    url: 'https://linear.app/cdwr/issue/COD-9',
    shortId: 'CMS-12',
    verdict: 'bug',
    release: null,
    tenant: null,
    sentryUrl: null,
    agent: null,
    snoozed: false,
    todo: ''
  };
  const fresh = (): DeskState => {
    const s = createState();
    s.data.tenants = payload([
      tenant('acme', { sentry: sentry({ fresh: [freshIssue()] }) }),
      shared()
    ]);
    s.ui.sitesTab = 'problems';
    return s;
  };
  const withTarget = (s: DeskState): DeskState => {
    s.controls.target = {
      supabaseUrl: 'https://x.supabase.co',
      controlToken: 't'
    };
    return s;
  };

  it('links the problem to its ticket', () => {
    const { container, onPress } = mount(fresh(), [], false, [issue]);
    fireEvent.click(
      container.querySelector<HTMLElement>(
        '[data-ticket="COD-9"]'
      ) as HTMLElement
    );
    expect(onPress).toHaveBeenCalledWith({ kind: 'url', url: issue.url });
    expect(container.querySelector('[data-triage]')).toBeNull();
  });

  it('reads a closed ticket as the issue coming back and keeps Triage', () => {
    const { container, onPress, onTriage } = mount(
      withTarget(fresh()),
      [],
      false,
      [],
      [
        {
          id: 'COD-7',
          title: 'CMS-12 TypeError',
          url: 'https://linear.app/cdwr/issue/COD-7',
          shortId: 'CMS-12',
          outcome: 'Canceled'
        }
      ]
    );
    const link = container.querySelector<HTMLElement>('[data-ticket="COD-7"]');
    expect(link?.parentElement?.textContent).toBe(
      'Came back afterCOD-7(Canceled)'
    );
    fireEvent.click(link as HTMLElement);
    expect(onPress).toHaveBeenCalledWith({
      kind: 'url',
      url: 'https://linear.app/cdwr/issue/COD-7'
    });
    fireEvent.click(
      container.querySelector<HTMLElement>(
        '[data-triage="CMS-12"]'
      ) as HTMLElement
    );
    expect(onTriage).toHaveBeenCalledWith('CMS-12');
  });

  it('says so when the closed Sentry tickets could not be read', () => {
    const s = fresh();
    expect(
      mount(s).container.querySelector('[data-closed-sentry-unread]')
    ).toBeNull();
    cleanup();
    s.errors.set('list:sentry', { code: 'network', message: 'down' });
    expect(
      mount(s).container.querySelector('[data-closed-sentry-unread]')
        ?.textContent
    ).toContain("closed Sentry tickets couldn't load");
  });

  it('offers Triage without a ticket when the desk has a control target', () => {
    const { container, onTriage } = mount(withTarget(fresh()));
    fireEvent.click(
      container.querySelector<HTMLElement>(
        '[data-triage="CMS-12"]'
      ) as HTMLElement
    );
    expect(onTriage).toHaveBeenCalledWith('CMS-12');
  });

  it('hides Triage without a control target', () => {
    const { container } = mount(fresh());
    expect(container.querySelector('[data-triage]')).toBeNull();
  });

  it('disables Triage while the command is pending', () => {
    const s = withTarget(fresh());
    s.data.deskCommands = [
      {
        id: 1,
        at: NOW.toISOString(),
        host: 'nuc',
        kind: 'triage',
        args: { shortId: 'CMS-12' },
        actor: 'desk',
        status: 'pending',
        applied_at: null,
        note: null
      }
    ];
    const { container } = mount(s);
    const button = container.querySelector<HTMLButtonElement>(
      '[data-triage="CMS-12"]'
    );
    expect(button?.textContent).toBe('Triage requested');
    expect(button?.disabled).toBe(true);
  });

  it('shows the motion in flight on a down problem', () => {
    const restart: Motion = {
      kind: 'restart',
      label: 'Restarting cdwr-cms-zed',
      since: NOW.getTime() - 50_000,
      app: 'cdwr-cms-zed'
    };
    const { container } = mount(desk('problems'), [restart]);
    expect(
      container.querySelector('[data-motion="restart"]')?.textContent
    ).toContain('Restarting cdwr-cms-zed');
  });
});
