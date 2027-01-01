// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WINDOW_DAYS } from '../../supabase';
import { type Model, model } from '../model';
import type { DeskState, Detail } from '../state';
import {
  type HostPane as HostPaneView,
  type RunPane as RunPaneView,
  hostPane,
  runPane
} from '../view/agent';
import { NOW, filled, hostSample } from '../view/fixtures';

import { HostPane, RunPane } from './agent-panes';
import { stubDom } from './dom-stubs';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const detail = (over: Partial<Detail> = {}): Detail => ({
  steps: 2,
  done: 1,
  next: null,
  idea: null,
  sentry: null,
  blockedBy: [],
  pr: null,
  prAt: null,
  ...over
});

const session = (host: string, kind: string, ago: number) =>
  ({
    id: `${host}-${kind}`,
    host,
    kind,
    last_seen: new Date(NOW.getTime() - ago * 6e4).toISOString()
  }) as never;

/** The pane of the one run of the filled desk, after `build` has changed it */
const runOf = (
  build: (s: DeskState) => void = () => undefined
): RunPaneView => {
  const s = filled();
  build(s);
  const id = s.data.runs?.rows[0]?.started ?? '';
  const p = runPane(model(s, NOW), s.details, s.data.usage, id);
  if (!p) throw new Error('no run pane');
  return p;
};

const mountRun = (pane: RunPaneView) => {
  const on = { onClose: vi.fn(), onTicket: vi.fn() };
  const utils = render(<RunPane pane={pane} now={NOW} {...on} />);
  return { ...utils, ...on };
};

const hostOf = (
  id: string,
  build: (s: DeskState) => void = () => undefined
): { pane: HostPaneView; m: Model } => {
  const s = filled();
  build(s);
  const m = model(s, NOW);
  const pane = hostPane(m, id);
  if (!pane) throw new Error('no host pane');
  return { pane, m };
};

const mountHost = (id: string, build?: (s: DeskState) => void) => {
  const { pane, m } = hostOf(id, build);
  const on = { onClose: vi.fn(), onProblem: vi.fn() };
  const utils = render(<HostPane pane={pane} m={m} now={NOW} {...on} />);
  return { ...utils, ...on };
};

describe('RunPane', () => {
  it('names the run by its time and shows its outcome, ticket and facts', () => {
    const { container } = mountRun(runOf());
    expect(screen.getByLabelText('Run 2026-10-29 11:50')).toBeTruthy();
    expect(container.querySelector('h2')?.textContent).toBe('failed · COD-1');
    const facts = container.querySelector('dl')?.textContent ?? '';
    expect(facts).toContain('Detail');
    expect(facts).toContain('Started');
    expect(facts).toContain('Finished');
    expect(facts).toContain('still running');
  });

  it('shows the time a finished run took', () => {
    const pane = runOf((s) => {
      const r = s.data.runs;
      const row = r?.rows[0];
      if (r && row)
        r.rows = [
          { ...row, finished: new Date('2026-10-29T11:52:05').toISOString() }
        ];
    });
    const { container } = mountRun(pane);
    const facts = container.querySelector('dl')?.textContent ?? '';
    expect(facts).not.toContain('still running');
    expect(facts).toContain('2 m 5 s');
  });

  it("lists the ticket's steps with their marks", () => {
    const { container } = mountRun(
      runOf((s) =>
        s.details.set('COD-1', {
          ...detail(),
          stepList: [
            { text: 'Write it', mark: 'done' },
            { text: 'Test it', mark: 'now' },
            { text: 'Ship it', mark: 'next' }
          ]
        })
      )
    );
    const steps = [
      ...container.querySelectorAll<HTMLElement>('[data-section="steps"] li')
    ];
    expect(steps.map((li) => [li.dataset.mark, li.textContent])).toEqual([
      ['done', '✓Write it'],
      ['now', '→Test it'],
      ['next', '·Ship it']
    ]);
  });

  it('says the desk holds no steps, and points to the ticket', () => {
    const { container } = mountRun(runOf());
    expect(container.querySelector('[data-section="steps"]')).toBeNull();
    expect(screen.getByText(/holds no plan steps for COD-1/)).toBeTruthy();
  });

  it('says the run worked on no ticket, and offers no ticket button', () => {
    const { container } = mountRun(
      runOf((s) => {
        const r = s.data.runs;
        const row = r?.rows[0];
        if (r && row) r.rows = [{ ...row, ticket: '–' }];
      })
    );
    expect(screen.getByText('The run worked on no ticket.')).toBeTruthy();
    expect(container.querySelector('[data-ticket]')).toBeNull();
    expect(container.querySelector('h2')?.textContent).toBe('failed');
  });

  it("labels the cost as the ticket's spend over the usage window", () => {
    const { container } = mountRun(
      runOf((s) => {
        const r = s.data.runs;
        const row = r?.rows[0];
        if (r && row) r.rows = [{ ...row, ticket: 'COD-30' }];
      })
    );
    expect(container.querySelector('[data-section="usage"]')?.textContent).toBe(
      '$6 for COD-30 over the last 30 days'
    );
    expect(
      screen.getByText(/The usage figure is simulated on Max/)
    ).toBeTruthy();
  });

  it('says no usage is recorded for a ticket without a row', () => {
    const { container } = mountRun(runOf());
    expect(container.querySelector('[data-section="usage"]')?.textContent).toBe(
      'No usage is recorded for this run’s ticket.'
    );
  });

  it('reads the cost as this run, the ticket total and the usage window', () => {
    const { container } = mountRun(
      runOf((s) => {
        const r = s.data.runs;
        const row = r?.rows[0];
        if (r && row)
          r.rows = [
            { ...row, ticket: 'COD-30', detail: 'x · $10.88 in 157 turns' },
            {
              ...row,
              ticket: 'COD-30',
              started: 'b',
              detail: 'x · $12.56 in 90 turns'
            }
          ];
      })
    );
    const text = (section: string) =>
      container.querySelector(`[data-section="${section}"]`)?.textContent;
    expect(text('cost')).toBe('$10.88 in 157 turns');
    expect(text('ticket-cost')).toBe(
      `$10.88 of $23.44 for COD-30 over 2 runs in the last ${WINDOW_DAYS} days`
    );
    expect(text('usage')).toBe('$6 for COD-30 over the last 30 days');
  });

  it('reads the ticket total alone when this run records no cost', () => {
    const { container } = mountRun(
      runOf((s) => {
        const r = s.data.runs;
        const row = r?.rows[0];
        if (r && row)
          r.rows = [
            { ...row, detail: 'no cost' },
            {
              ...row,
              started: 'b',
              detail: 'x · $10.88 in 1 turns'
            },
            {
              ...row,
              started: 'c',
              detail: 'x · $12.56 in 90 turns'
            }
          ];
      })
    );
    const text = (section: string) =>
      container.querySelector(`[data-section="${section}"]`)?.textContent;
    expect(text('cost')).toBe('This run records no cost.');
    expect(text('ticket-cost')).toBe(
      `$23.44 for COD-1 over 2 runs in the last ${WINDOW_DAYS} days`
    );
  });

  it('says 1 turn for a single turn', () => {
    const { container } = mountRun(
      runOf((s) => {
        const r = s.data.runs;
        const row = r?.rows[0];
        if (r && row) r.rows = [{ ...row, detail: 'x · $2 in 1 turns' }];
      })
    );
    expect(container.querySelector('[data-section="cost"]')?.textContent).toBe(
      '$2.00 in 1 turn'
    );
  });

  it('words the total for a ticket with one run, and drops the turns when unknown', () => {
    const { container } = mountRun(
      runOf((s) => {
        const r = s.data.runs;
        const row = r?.rows[0];
        if (r && row) r.rows = [{ ...row, detail: 'x · $10.88 in ? turns' }];
      })
    );
    expect(container.querySelector('[data-section="cost"]')?.textContent).toBe(
      '$10.88'
    );
    expect(
      container.querySelector('[data-section="ticket-cost"]')?.textContent
    ).toBe(`$10.88 for COD-1 over 1 run in the last ${WINDOW_DAYS} days`);
  });

  it('says the run records no cost, and draws no ticket total', () => {
    const { container } = mountRun(runOf());
    expect(container.querySelector('[data-section="cost"]')?.textContent).toBe(
      'This run records no cost.'
    );
    expect(container.querySelector('[data-section="ticket-cost"]')).toBeNull();
  });

  it('opens the ticket from Open COD-n', () => {
    const { container, onTicket } = mountRun(runOf());
    const button = container.querySelector('[data-ticket="COD-1"]');
    expect(button?.textContent).toBe('Open COD-1');
    fireEvent.click(button as HTMLElement);
    expect(onTicket).toHaveBeenCalledWith('COD-1');
  });

  it('closes from the close button and the back button', () => {
    const { container, onClose } = mountRun(runOf());
    fireEvent.click(
      container.querySelector('[data-pane="close"]') as HTMLElement
    );
    fireEvent.click(
      container.querySelector('[data-pane="back"]') as HTMLElement
    );
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('HostPane', () => {
  it('shows the NUC with its state, heartbeat and figures', () => {
    const { container } = mountHost('nuc');
    expect(screen.getByLabelText('Host nuc')).toBeTruthy();
    expect(container.querySelector('h2')?.textContent).toBe('nuc');
    const metrics = [
      ...container.querySelectorAll<HTMLElement>('[data-section="metrics"] dt')
    ].map((e) => e.textContent);
    expect(metrics).toEqual(['CPU', 'Memory', 'Swap', 'Disk']);
    expect(screen.getByText('A sample every 10 min.')).toBeTruthy();
    expect(container.textContent).toContain('heartbeat 0 s ago');
  });

  it('flags the figure that is over its threshold', () => {
    const { container } = mountHost('nuc', (s) => {
      s.data.hostMetrics = [hostSample(0, { mem_available: 0.2 * 2 ** 30 })];
    });
    const over = [
      ...container.querySelectorAll<HTMLElement>('[data-over]')
    ].map((e) => e.querySelector('dt')?.textContent);
    expect(over).toEqual(['Memory']);
  });

  it('shows the NUC row, the health checks and the versions', () => {
    const { container } = mountHost('nuc');
    expect(container.textContent).toContain('HEALTH CHECKS');
    expect(container.textContent).toContain('VERSIONS & UPDATES');
    expect(container.textContent).toContain('queue_state parses');
    expect(container.textContent).toContain('Scheduler scripts');
    expect(container.querySelector('.pf-box.mac')).toBeNull();
  });

  it('opens the problem card from a failing check', () => {
    const { container, onProblem } = mountHost('nuc', (s) => {
      s.data.connection.live = false;
      s.data.connection.downSince = NOW.getTime() - 60e3;
    });
    const button = container.querySelector('.pf-problem') as HTMLElement;
    fireEvent.click(button);
    expect(onProblem).toHaveBeenCalledWith(button.dataset.problem);
  });

  it('shows the Mac panel and what it did today, and no NUC checks', () => {
    const { container } = mountHost('mac', (s) => {
      s.data.sessions = [session('mac', 'attended', 1)];
    });
    expect(screen.getByLabelText('Host mac')).toBeTruthy();
    expect(container.querySelector('.pf-box.mac')).not.toBeNull();
    expect(container.textContent).toContain('mac today');
    expect(container.querySelector('[data-section="metrics"]')).toBeNull();
    expect(container.textContent).not.toContain('HEALTH CHECKS');
    expect(container.textContent).not.toContain('VERSIONS & UPDATES');
  });

  it('closes from the close button', () => {
    const { container, onClose } = mountHost('nuc');
    fireEvent.click(
      container.querySelector('[data-pane="close"]') as HTMLElement
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
