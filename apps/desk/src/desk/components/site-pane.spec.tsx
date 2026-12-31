// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlatformApi } from '../../tenants/actions';
import {
  NOW,
  flyApp,
  freshIssue,
  machine,
  minutesAgo,
  payload,
  sentry,
  shared,
  tenant,
  topIssue
} from '../../tenants/fixtures';
import { type TenantsView, tenantsView } from '../../tenants/status';
import type { PlatformCommandState } from '../commands';
import type { SentryClosed, SentryRow } from '../model';
import { deployRun } from '../view/fixtures';
import type { Motion } from '../view/overview';
import { sitePane } from '../view/sites';

import { stubDom } from './dom-stubs';
import { SitePane } from './site-pane';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const deploy: Motion = {
  kind: 'deploy',
  label: 'Deploying a164f2a',
  since: NOW.getTime() - 100_000,
  sha: 'a164f2a',
  runId: 7
};

const runs = [
  deployRun(
    2,
    { run_id: 7, status: 'in_progress', started_at: minutesAgo(2) },
    NOW
  ),
  deployRun(
    60,
    {
      run_id: 6,
      status: 'completed',
      conclusion: 'success',
      started_at: minutesAgo(70),
      updated_at: minutesAgo(65)
    },
    NOW
  )
];

const mount = (
  key = 'acme',
  motions: Motion[] = [],
  commands = new Map<string, PlatformCommandState>(),
  host: string | null = 'nuc',
  tickets: SentryRow[] = [],
  acme = tenant('acme', {
    changed_at: { status: minutesAgo(30), problems: {} }
  }),
  closed: SentryClosed[] = []
) => {
  const view = tenantsView(payload([acme, shared()]), NOW);
  const send = vi
    .fn()
    .mockResolvedValue({ id: 1, status: 'pending', note: '' });
  const platform: PlatformApi = { can: true, host, commands, send };
  const on = { onClose: vi.fn(), onPress: vi.fn(), onDeploys: vi.fn() };
  const draw = (v: TenantsView) => {
    const pane = sitePane(v, key, motions, runs, tickets, NOW, closed);
    if (!pane) throw new Error('no pane');
    return <SitePane pane={pane} now={NOW} platform={platform} {...on} />;
  };
  const utils = render(draw(view));
  return {
    ...utils,
    ...on,
    send,
    redraw: (v: TenantsView) => utils.rerender(draw(v))
  };
};

const openMenu = () => {
  const more = screen.getByRole('button', { name: 'More actions for ACME' });
  fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
  fireEvent.keyDown(more, { key: 'Enter' });
};

describe('SitePane', () => {
  it('heads the pane with the state, since and the name', () => {
    mount();
    const pane = screen.getByRole('complementary', { name: 'Site ACME' });
    expect(within(pane).getByRole('heading', { name: 'ACME' })).toBeTruthy();
    expect(within(pane).getByText('up')).toBeTruthy();
    expect(within(pane).getByText(/^since /)).toBeTruthy();
  });

  it('draws a fact with its badge', () => {
    mount(
      'acme',
      [],
      new Map(),
      'nuc',
      [],
      tenant('acme', {
        showcase: { resetAt: minutesAgo(30), outcome: 'failed: boom' }
      })
    );
    const value = screen.getByText('Showcase reset').nextElementSibling;
    expect(value).toBeTruthy();
    expect(within(value as HTMLElement).getByText('failed')).toBeTruthy();
  });

  it('opens the site with its one button', () => {
    const { onPress } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Open site' }));
    expect(onPress).toHaveBeenCalledWith({
      kind: 'url',
      url: 'https://acme.example.com'
    });
  });

  it('has no Open site on the shared row, which has no domain or commands', () => {
    mount('_shared');
    expect(screen.queryByRole('button', { name: 'Open site' })).toBeNull();
    expect(screen.queryByRole('button', { name: /More actions/ })).toBeNull();
  });

  it('draws the sections: apps, facts, earlier; Happening now only in motion', () => {
    const { container, unmount } = mount();
    expect(container.querySelector('[data-section="happening"]')).toBeNull();
    expect(container.querySelectorAll('[data-app]')).toHaveLength(2);
    expect(screen.getByText('Facts')).toBeTruthy();
    expect(screen.getByText('deploy #6 · 0123456 · success')).toBeTruthy();
    unmount();
    const moving = mount('acme', [deploy]);
    const section = moving.container.querySelector(
      '[data-section="happening"]'
    ) as HTMLElement;
    expect(within(section).getByText('Deploying a164f2a')).toBeTruthy();
    expect(within(section).getByText('run #7 · running')).toBeTruthy();
  });

  describe('Why degraded', () => {
    const spike = tenant('acme', {
      sentry: sentry({
        count24h: 40,
        open24h: 40,
        count7d: 46,
        top: topIssue(),
        fresh: [freshIssue()]
      }),
      changed_at: {
        status: minutesAgo(30),
        problems: { 'acme:errors': minutesAgo(20) }
      }
    });
    const ticket: SentryRow = {
      id: 'COD-9',
      title: 'CMS-4F TypeError: x is undefined',
      url: 'https://linear.app/cdwr/issue/COD-9',
      shortId: 'CMS-4F',
      verdict: 'bug',
      release: null,
      tenant: null,
      sentryUrl: null,
      agent: null,
      snoozed: false,
      todo: ''
    };
    const section = (c: HTMLElement) =>
      c.querySelector<HTMLElement>('[data-section="why"]');

    it('names the cause, the severity and the ticket that holds it', () => {
      const { container } = mount(
        'acme',
        [],
        new Map(),
        'nuc',
        [ticket],
        spike
      );
      const why = section(container) as HTMLElement;
      expect(screen.getByText('Why degraded')).toBeTruthy();
      expect(
        within(why).getByText('Error spike: 40 open in 24 hours')
      ).toBeTruthy();
      expect(why.textContent).toContain('2 open problems · since ');
      const link = within(why).getByRole('link');
      expect(link.getAttribute('href')).toBe(ticket.url);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.textContent).toBe(`COD-9 ${ticket.title}`);
    });

    it('says nobody yet without a ticket', () => {
      const { container } = mount('acme', [], new Map(), 'nuc', [], spike);
      const why = section(container) as HTMLElement;
      expect(within(why).queryByRole('link')).toBeNull();
      expect(why.textContent).toContain('On it: Nobody yet');
    });

    it.each(['Done', 'Canceled'] as const)(
      'reads a %s ticket as the issue coming back, linked to it',
      (outcome) => {
        const closed: SentryClosed = {
          id: 'COD-7',
          title: ticket.title,
          url: 'https://linear.app/cdwr/issue/COD-7',
          shortId: 'CMS-4F',
          outcome
        };
        const { container } = mount('acme', [], new Map(), 'nuc', [], spike, [
          closed
        ]);
        const why = section(container) as HTMLElement;
        const link = within(why).getByRole('link');
        expect(link.getAttribute('href')).toBe(closed.url);
        expect(link.textContent).toBe('COD-7');
        expect(container.querySelector('[data-why-who]')?.textContent).toBe(
          `Came back after COD-7 (${outcome})`
        );
      }
    );

    it('is absent on a site that is not degraded', () => {
      const { container } = mount();
      expect(section(container)).toBeNull();
      expect(screen.queryByText('Why degraded')).toBeNull();
    });
  });

  describe('App health', () => {
    const withHealth = (health: unknown, machines = [machine()]) =>
      tenant('acme', {
        apps: [flyApp('cdwr-cms-acme', 'cms', { health, machines })],
        changed_at: { status: minutesAgo(30), problems: {} }
      });
    const card = (c: HTMLElement) =>
      c.querySelector<HTMLElement>('[data-app="cdwr-cms-acme"]') as HTMLElement;

    it('shows an asleep badge and a nightly request for a suspended app', () => {
      const { container } = mount(
        'acme',
        [],
        new Map(),
        'nuc',
        [],
        withHealth(
          {
            ok: true,
            status: null,
            ms: null,
            reason: null,
            asleep: true,
            probe: {
              ok: true,
              status: 200,
              ms: 80,
              at: '2026-11-15T03:41:00.000Z'
            }
          },
          [machine({ state: 'suspended' })]
        )
      );
      const app = card(container);
      expect(
        within(app).getByText('asleep', { selector: 'span' })
      ).toBeTruthy();
      expect(app.textContent).toContain(
        'asleep · nightly request 200 in 80 ms at 03:41 UTC'
      );
    });

    it('shows the reason Fly gives when the app is down', () => {
      const { container } = mount(
        'acme',
        [],
        new Map(),
        'nuc',
        [],
        withHealth({
          ok: false,
          status: null,
          ms: null,
          reason: 'Machine 1 fails its check servicecheck-00',
          asleep: false,
          probe: null
        })
      );
      const app = card(container);
      expect(within(app).getByText('down')).toBeTruthy();
      expect(app.textContent).toContain(
        'Machine 1 fails its check servicecheck-00'
      );
    });

    it('shows the old health line for a row from before Fly checks', () => {
      const { container } = mount(
        'acme',
        [],
        new Map(),
        'nuc',
        [],
        withHealth({ ok: true, status: 200, ms: 120 })
      );
      expect(card(container).textContent).toContain('health 200 · 120 ms');
    });
  });

  it('lists the commands in the ⋯ menu', () => {
    mount();
    openMenu();
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Close site',
      'Open site',
      'Restart cdwr-cms-acme',
      'Revert cdwr-cms-acme',
      'Revert cdwr-headless-acme'
    ]);
  });

  it('sends a command only once the slug is typed', async () => {
    const { send } = mount();
    openMenu();
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Restart cdwr-cms-acme' })
    );
    const input = await screen.findByLabelText('Type acme to confirm');
    const confirm = screen.getByRole('button', {
      name: 'Confirm: Restart cdwr-cms-acme'
    });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'acme' } });
    fireEvent.click(confirm);
    expect(send).toHaveBeenCalledWith(
      'nuc',
      'restart',
      expect.objectContaining({ tenant: 'acme', app: 'cdwr-cms-acme' })
    );
  });

  const restartCms = async () => {
    openMenu();
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Restart cdwr-cms-acme' })
    );
    const input = await screen.findByLabelText('Type acme to confirm');
    fireEvent.change(input, { target: { value: 'acme' } });
    return screen.getByRole('button', {
      name: 'Confirm: Restart cdwr-cms-acme'
    });
  };

  it('sends the arguments of the row as it stands at the confirm', async () => {
    const { send, redraw } = mount();
    const confirm = await restartCms();
    const sha = 'd'.repeat(40);
    redraw(
      tenantsView(
        payload([
          tenant('acme', {
            apps: [
              flyApp('cdwr-cms-acme', 'cms', {
                machines: [machine({ sha })]
              })
            ]
          }),
          shared()
        ]),
        NOW
      )
    );
    fireEvent.click(confirm);
    expect(send).toHaveBeenCalledWith('nuc', 'restart', {
      tenant: 'acme',
      app: 'cdwr-cms-acme',
      sha
    });
  });

  it('sends nothing when the command is gone at the confirm', async () => {
    const { send, redraw } = mount();
    await restartCms();
    redraw(tenantsView(payload([tenant('acme', { apps: [] }), shared()]), NOW));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByText(/no longer available/)).toBeTruthy();
  });

  it('says where each command stands: pending, applied, refused', () => {
    const commands = new Map<string, PlatformCommandState>([
      ['restart cdwr-cms-acme', { state: 'pending', since: NOW.getTime() }],
      ['rollback cdwr-cms-acme', { state: 'applied', at: null }],
      ['rollback cdwr-headless-acme', { state: 'refused', note: 'no image' }]
    ]);
    const { container } = mount('acme', [], commands);
    const text = (key: string) =>
      container.querySelector(`[data-platform-status="${key}"]`)?.textContent;
    expect(text('restart cdwr-cms-acme')).toBe(
      'Restart cdwr-cms-acme: pending: the NUC applies it on its next tick'
    );
    expect(text('rollback cdwr-cms-acme')).toBe(
      'Revert cdwr-cms-acme: applied'
    );
    expect(text('rollback cdwr-headless-acme')).toBe(
      'Revert cdwr-headless-acme: no image'
    );
  });

  it('shows where the gate password is after an applied close', () => {
    const commands = new Map<string, PlatformCommandState>([
      ['gate acme', { state: 'applied', at: null, action: 'close' }]
    ]);
    const { container } = mount('acme', [], commands);
    const box = container.querySelector(
      '[data-platform-password]'
    ) as HTMLElement;
    expect(box.textContent).toContain(
      '/tenants/acme/apps/cms SITE_GATE_PASSWORD'
    );
    expect(box.textContent).toContain(
      '/tenants/acme/apps/headless SITE_GATE_PASSWORD'
    );
  });

  it('disables the commands without a host', () => {
    mount('acme', [], new Map(), null);
    openMenu();
    expect(
      screen
        .getByRole('menuitem', { name: 'Restart cdwr-cms-acme' })
        .getAttribute('aria-disabled')
    ).toBe('true');
  });

  it('closes and goes to the deploys', () => {
    const { onClose, onDeploys } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Close pane' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Deploys →' }));
    expect(onDeploys).toHaveBeenCalledTimes(1);
  });
});
