// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hhmm } from '../format';
import type { AgentWidget, StateWidget, Tone } from '../view/overview';

import { StateWidgetCard } from './state-widget';

afterEach(cleanup);

const SITES = [
  'up',
  'down',
  'behind main',
  'gated',
  'certificates',
  'in motion'
];

const widget = (over: Partial<StateWidget> = {}): StateWidget => ({
  part: 'sites',
  tone: 'ok',
  headline: 'All 4 up',
  facts: SITES.map((label, n) => ({ label, value: String(n) })),
  since: null,
  detail: null,
  action: null,
  ...over
});

const mount = (w: StateWidget, onPage = vi.fn()) => {
  const utils = render(
    <StateWidgetCard
      widget={w}
      onPage={onPage}
      actions={w.action ? <button type="button">act</button> : null}
    />
  );
  return { ...utils, onPage };
};

describe('StateWidgetCard', () => {
  it('draws a green widget with the check, the headline and the six fixed slots', () => {
    const { container } = mount(widget());
    expect(screen.getByText('All 4 up')).toBeTruthy();
    expect(container.querySelector('[aria-label="all good"]')).not.toBeNull();
    expect(
      [...container.querySelectorAll('.grid > div > span')].map(
        (e) => e.textContent
      )
    ).toEqual(SITES);
    // Nothing but the title row, the headline and the facts
    expect(container.querySelector('button')).toBeNull();
  });

  it.each([
    ['motion', 'in motion'],
    ['warn', 'needs a look'],
    ['bad', 'failing'],
    ['unknown', 'unknown']
  ] as const)('marks a %s widget with its icon and tints it', (tone, mark) => {
    const { container } = mount(widget({ tone, headline: 'Something' }));
    expect(container.querySelector(`[aria-label="${mark}"]`)).not.toBeNull();
    expect(container.querySelector('[aria-label="all good"]')).toBeNull();
    expect(
      container.querySelector('[data-tone]')?.getAttribute('data-tone')
    ).toBe(tone);
  });

  it('turns the arc of a widget in motion, unless motion is reduced', () => {
    const { container } = mount(widget({ tone: 'motion' }));
    const arc = container.querySelector('[aria-label="in motion"]');
    expect(arc?.getAttribute('class')).toContain('motion-safe:animate-');
  });

  it('colours the headline and a fact by tone', () => {
    const { container } = mount(
      widget({
        tone: 'bad',
        headline: 'zed is down',
        facts: [{ label: 'down', value: '1', tone: 'bad' as Tone }]
      })
    );
    expect(screen.getByText('zed is down').className).toContain(
      'text-bad-text'
    );
    expect(container.querySelector('b')?.className).toContain('text-bad-text');
  });

  it('says what is wrong and since when, next to the action', () => {
    const since = new Date('2026-10-29T13:48:00').getTime();
    mount(
      widget({
        tone: 'bad',
        detail: 'health check failed',
        since,
        action: {
          kind: 'restart',
          label: 'Restart',
          tenant: 'zed',
          app: 'cdwr-cms-zed'
        }
      })
    );
    expect(
      screen.getByText(`health check failed · since ${hhmm(since)}`)
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'act' })).toBeTruthy();
  });

  it('links to its page', () => {
    const { onPage } = mount(widget({ part: 'database', headline: 'Healthy' }));
    fireEvent.click(screen.getByRole('link', { name: 'Open Database' }));
    expect(onPage).toHaveBeenCalledWith('database');
  });

  it('links Deploys to the Deploys tab of Sites', () => {
    const { onPage } = mount(
      widget({ part: 'deploys', headline: 'All deployed' })
    );
    const link = screen.getByRole('link', { name: 'Open Deploys' });
    expect(link.getAttribute('href')).toBe('#/sites/deploys');
    fireEvent.click(link);
    expect(onPage).toHaveBeenCalledWith('sites', 'deploys');
  });

  it('shows dashes while nothing is known', () => {
    const { container } = mount(
      widget({
        tone: 'unknown',
        headline: 'No data',
        facts: SITES.map((label) => ({ label, value: '–' }))
      })
    );
    expect(
      [...container.querySelectorAll('.grid > div > b')].map(
        (e) => e.textContent
      )
    ).toEqual(SITES.map(() => '–'));
  });

  it('draws the agent as one line, the limit bar and the plan', () => {
    const agent: AgentWidget = {
      part: 'agent',
      tone: 'ok',
      headline: 'Working · COD-974',
      facts: [
        { label: 'step', value: 'step 3 of 5' },
        { label: 'host', value: 'agent-host' },
        { label: 'time', value: '42 min' },
        { label: 'limit', value: '3/4' },
        { label: 'plan', value: '38 % · 61 %' }
      ],
      since: null,
      detail: null,
      action: null,
      bars: {
        limit: { used: 3, max: 4 },
        plan: [
          { kind: 'five_hour', pct: 38 },
          { kind: 'seven_day', pct: 61 }
        ]
      }
    };
    const { container } = mount(agent);
    expect(screen.getByText('step 3 of 5 · agent-host · 42 min')).toBeTruthy();
    expect(screen.getByText('limit 3/4')).toBeTruthy();
    expect(screen.getByText('plan 38 % · 61 %')).toBeTruthy();
    expect(
      container
        .querySelector('[role="progressbar"]')
        ?.getAttribute('aria-valuenow')
    ).toBeDefined();
  });
});
