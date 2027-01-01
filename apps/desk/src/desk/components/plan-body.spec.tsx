// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Limits, model } from '../model';
import type { DeskState } from '../state';
import type { PlanHold } from '../types';
import { NOW, filled, hourRow, planSample, runs, view } from '../view/fixtures';

import { PlanBody } from './agent-tabs';
import { stubDom } from './dom-stubs';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const target = { supabaseUrl: 'https://x.supabase.co', controlToken: 't' };

type Over = {
  hold?: Limits['hold'];
  planHold?: PlanHold;
  controls?: boolean;
};

/** The filled desk with the usage hold, the thresholds and the control token a case sets */
const desk = ({ hold = null, planHold, controls = false }: Over = {}) => {
  const s: DeskState = filled();
  const base = runs(view(planHold ? { planHold } : {}));
  s.data.runs = { ...base, job: base.job && { ...base.job, hold } };
  if (controls) s.controls.target = target;
  return s;
};

const mount = (s: DeskState) => {
  const actions = { step: vi.fn(), apply: vi.fn() };
  const { container } = render(
    <PlanBody m={model(s, NOW)} state={s} now={NOW} actions={actions} />
  );
  const q = <T extends HTMLElement>(sel: string) =>
    container.querySelector<T>(sel);
  return { container, actions, q };
};

const READ: PlanHold = { background: 70, work: 90, read: true };

describe('the Plan tab hold block', () => {
  it('says nothing is held, quietly', () => {
    const { q } = mount(desk());
    expect(q('[data-plan-hold="none"]')?.textContent).toBe('Nothing held');
    expect(q('[role="status"][data-plan-hold]')).toBeNull();
  });

  it.each([
    [
      'background',
      'Background launches wait',
      '7-day projected 92%',
      '7-day projected 92%. Implementing, planning and chat go on.'
    ],
    [
      'work',
      'Work and background wait',
      '5-hour projected 96%',
      '5-hour projected 96%.'
    ],
    ['all', 'All launches wait', '5-hour used up', '5-hour used up.']
  ] as const)(
    'says what waits while %s is held',
    (group, title, text, reason) => {
      const { q } = mount(desk({ hold: { group, text } }));
      const block = q(`[data-plan-hold="${group}"]`);
      expect(block?.textContent).toContain(title);
      expect(block?.textContent).toContain(reason);
      expect(block?.className).toContain('border-warn');
      expect(q('[data-plan-hold="none"]')).toBeNull();
    }
  );

  it("reads the gate's sentence as one, capitalised", () => {
    const { q } = mount(
      desk({
        hold: {
          group: 'background',
          text: "the plan hasn't reported its 5-hour window"
        }
      })
    );
    expect(q('[data-plan-hold="background"]')?.textContent).toContain(
      "The plan hasn't reported its 5-hour window. Implementing, planning and chat go on."
    );
  });

  it('sits above the windows', () => {
    const { container } = mount(
      desk({
        hold: { group: 'background', text: '7-day projected 92%' },
        planHold: READ
      })
    );
    const block = container.querySelector('[data-plan-hold]');
    const tick = container.querySelector('[data-tick]');
    expect(
      block &&
        tick &&
        block.compareDocumentPosition(tick) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });
});

describe('the Plan tab windows', () => {
  it('draws both thresholds as ticks with their numbers on each bar', () => {
    const { container } = mount(desk({ planHold: READ }));
    const ticks = [
      ...container.querySelectorAll<HTMLElement>('[data-tick]')
    ].map((t) => [t.dataset.tick, t.style.left]);
    expect(ticks).toEqual([
      ['background', '70%'],
      ['work', '90%'],
      ['background', '70%'],
      ['work', '90%']
    ]);
    expect(
      [...container.querySelectorAll('[data-tick-label]')].map(
        (t) => t.textContent
      )
    ).toEqual(['70', '90', '70', '90']);
  });

  it('draws the projection at reset behind the used share, amber once it reaches a threshold', () => {
    const { container } = mount(
      desk({ planHold: { background: 45, work: 90, read: true } })
    );
    const rects = [...container.querySelectorAll('rect.projected')];
    // 5-hour: 30% used, 50% projected; 7-day: 18% used, about 44% projected
    expect(
      rects.map((r) => Math.round(Number(r.getAttribute('width'))))
    ).toEqual([50, 44]);
    expect(
      rects.map((r) => r.getAttribute('class')?.includes('fill-warn'))
    ).toEqual([true, false]);
    const gauge = container.querySelector('svg.gauge');
    expect(gauge?.querySelector('rect.projected')).toBe(
      gauge?.querySelectorAll('rect')[1]
    );
  });

  it('draws the used share alone early in a window', () => {
    const s = desk();
    s.data.planUsage = [planSample('five_hour', 4.9, 5)];
    const { container } = mount(s);
    expect(container.querySelector('rect.projected')).toBeNull();
    expect(container.querySelector('svg.gauge rect.fill')).not.toBeNull();
  });

  it('keeps a card for a window the plan is not reporting', () => {
    const s = desk({ planHold: READ });
    s.data.planUsage = (s.data.planUsage ?? []).filter(
      (r) => r.kind === 'seven_day'
    );
    const { container, q } = mount(s);
    const missing = q('[data-plan-window-missing="five_hour"]');
    expect(missing?.textContent).toContain('5-hour window');
    expect(missing?.textContent).toContain(
      "No 5-hour sample: the plan isn't reporting this window."
    );
    // An empty bar with the ticks, as a reset window has, so both cards line up
    expect(container.querySelectorAll('svg.gauge')).toHaveLength(2);
    expect(missing?.querySelector('svg.gauge rect.projected')).toBeNull();
    expect(missing?.querySelectorAll('[data-tick]')).toHaveLength(2);
    expect(
      container.querySelector('[data-plan-window-missing] ~ div svg.gauge')
    ).not.toBeNull();
  });

  it('says there is no sample yet when both windows are missing', () => {
    const s = desk();
    s.data.planUsage = [];
    const { container } = mount(s);
    expect(container.textContent).toContain('No plan sample yet');
    expect(container.querySelector('[data-plan-window-missing]')).toBeNull();
  });

  it('draws no ticks when the host reports no thresholds', () => {
    const { container } = mount(desk());
    expect(container.querySelector('[data-tick]')).toBeNull();
    expect(container.querySelector('[data-tick-label]')).toBeNull();
    expect(container.querySelector('svg.gauge')).not.toBeNull();
  });

  const labels = (planHold: PlanHold) =>
    [
      ...mount(desk({ planHold })).container.querySelectorAll<HTMLElement>(
        '[data-tick-label]'
      )
    ].map((t) => [t.textContent, t.className, t.style.left]);

  it('sets a label at the right edge against it', () => {
    const [[text, cls, left]] = labels({
      background: 80,
      work: 100,
      read: true
    }).slice(-1);
    expect(text).toBe('100');
    expect(cls).toContain('right-0');
    expect(cls).not.toContain('-translate-x-1/2');
    expect(left).toBe('');
  });

  it('shares one label between thresholds within 8 points', () => {
    expect(labels({ background: 90, work: 95, read: true })).toEqual([
      ['90 · 95', expect.stringContaining('-translate-x-1/2'), '92.5%'],
      ['90 · 95', expect.stringContaining('-translate-x-1/2'), '92.5%']
    ]);
    cleanup();
    expect(labels({ background: 95, work: 100, read: true })[0]).toEqual([
      '95 · 100',
      expect.stringContaining('right-0'),
      ''
    ]);
    cleanup();
    expect(labels({ background: 100, work: 100, read: true })[0][0]).toBe(
      '100'
    );
  });

  it('keeps two labels for thresholds further apart', () => {
    expect(labels({ background: 70, work: 90, read: true })).toHaveLength(4);
  });
});

describe('the Plan tab thresholds', () => {
  it('shows the values read-only without the control token', () => {
    const { container, q } = mount(desk({ planHold: READ }));
    expect(q('[data-apply="plan-hold"]')).toBeNull();
    expect(container.querySelector('[data-step]')).toBeNull();
    const text = container.textContent ?? '';
    expect(text).toContain('Background holds at');
    expect(text).toContain('70%');
    expect(text).toContain('90%');
    expect(text).not.toContain('Defaults');
  });

  it('notes the defaults while the gate reads none', () => {
    const text = mount(
      desk({ planHold: { background: 80, work: 95, read: false } })
    ).container.textContent;
    expect(text).toContain('Defaults: none set yet.');
    expect(text).not.toContain("doesn't report");
  });

  it('reads only, with a note, when the host reports no thresholds', () => {
    const { q, container } = mount(desk({ controls: true }));
    expect(container.textContent).toContain(
      "The host doesn't report its thresholds yet."
    );
    expect(container.textContent).not.toContain('Defaults');
    expect(q<HTMLButtonElement>('[data-apply="plan-hold"]')?.disabled).toBe(
      true
    );
    for (const b of container.querySelectorAll<HTMLButtonElement>(
      '[data-step]'
    ))
      expect(b.disabled).toBe(true);
    cleanup();
    expect(mount(desk()).container.textContent).toContain(
      "The host doesn't report its thresholds yet."
    );
  });

  it('lets Apply write the defaults while they are unread', () => {
    const { q } = mount(
      desk({
        planHold: { background: 80, work: 95, read: false },
        controls: true
      })
    );
    expect(q<HTMLButtonElement>('[data-apply="plan-hold"]')?.disabled).toBe(
      false
    );
  });

  it('keeps the asked values in the steppers while the command is pending', () => {
    const s = desk({ planHold: READ, controls: true });
    s.data.deskCommands = [
      {
        id: 1,
        at: NOW.toISOString(),
        args: { background: 60, work: 85 },
        host: 'nuc',
        kind: 'plan-hold',
        status: 'applied',
        applied_at: NOW.toISOString(),
        note: null
      }
    ];
    const { container } = mount(s);
    const text = container.textContent ?? '';
    expect(text).toContain('60%');
    expect(text).toContain('85%');
    expect(text).toContain('pending…');
  });

  it('steps each threshold by 5', () => {
    const { q, actions } = mount(desk({ planHold: READ, controls: true }));
    fireEvent.click(q('[data-step="hold-background:5"]') as HTMLElement);
    expect(actions.step).toHaveBeenLastCalledWith('background', 5);
    fireEvent.click(q('[data-step="hold-work:-5"]') as HTMLElement);
    expect(actions.step).toHaveBeenLastCalledWith('work', -5);
  });

  it('keeps Apply off until a draft differs from what the gate reads', () => {
    const same = mount(desk({ planHold: READ, controls: true }));
    expect(
      same.q<HTMLButtonElement>('[data-apply="plan-hold"]')?.disabled
    ).toBe(true);
    cleanup();
    const s = desk({ planHold: READ, controls: true });
    s.controls.holdDrafts = { background: 60 };
    const changed = mount(s);
    const apply = changed.q<HTMLButtonElement>('[data-apply="plan-hold"]');
    expect(apply?.disabled).toBe(false);
    fireEvent.click(apply as HTMLElement);
    expect(changed.actions.apply).toHaveBeenCalledTimes(1);
  });

  it('refuses background above work, with the reason', () => {
    const s = desk({ planHold: READ, controls: true });
    s.controls.holdDrafts = { background: 95 };
    const { q, container } = mount(s);
    expect(q<HTMLButtonElement>('[data-apply="plan-hold"]')?.disabled).toBe(
      true
    );
    expect(container.textContent).toContain("Background can't be above work.");
  });

  it('takes no new thresholds while one is pending', () => {
    const s = desk({ planHold: READ, controls: true });
    s.controls.holdDrafts = { background: 60 };
    s.data.deskCommands = [
      {
        id: 1,
        at: NOW.toISOString(),
        args: { background: 60, work: 90 },
        host: 'nuc',
        kind: 'plan-hold',
        status: 'pending',
        applied_at: null,
        note: null
      }
    ];
    const { q, container } = mount(s);
    expect(q<HTMLButtonElement>('[data-apply="plan-hold"]')?.disabled).toBe(
      true
    );
    expect(container.textContent).toContain('pending…');
  });

  it('says which launches each threshold holds', () => {
    const text = mount(desk()).container.textContent ?? '';
    expect(text).toContain(
      'Background holds suggestions, reviews, refinement, devlog and triage'
    );
    expect(text).toContain('work holds implementing, planning and chat');
    expect(text).toContain('Either window used up holds everything');
  });
});

describe('the Plan tab use by kind', () => {
  const kinds = (s: DeskState) => {
    s.data.usageHours = [
      hourRow(0, 6, { host: 'nuc', role: 'implementing' }),
      hourRow(0, 2, { host: 'mac', role: 'orchestrating' }),
      hourRow(1, 1, { host: 'nuc', role: 'chat' }),
      hourRow(1, 1, { host: 'nuc', role: 'planning' })
    ];
    return s;
  };

  it('lists a row per kind and the total, in dollars with the share of the total', () => {
    const { container } = mount(kinds(desk()));
    const row = (k: string) =>
      container.querySelector<HTMLElement>(`tr[data-kind="${k}"]`)?.textContent;
    expect(row('implement')).toContain('NUC sessions');
    expect(row('implement')).toContain('$6.00');
    expect(row('implement')).toContain('60%');
    expect(row('attended')).toContain('Mac sessions');
    expect(row('attended')).toContain('$2.00');
    expect(row('attended')).toContain('20%');
    expect(row('chat')).toContain('$1.00');
    expect(row('background')).toContain('10%');
    expect(row('other')).toContain('$0.00');
    expect(row('total')).toContain('$10.00');
    expect(row('total')).not.toContain('%');
    expect(
      [...container.querySelectorAll('tbody tr')].map((r) =>
        r.getAttribute('data-kind')
      )
    ).toEqual([
      'implement',
      'attended',
      'chat',
      'background',
      'other',
      'total'
    ]);
  });

  it('heads the table with the windows and a share per window', () => {
    const { container } = mount(kinds(desk()));
    const heads = [...container.querySelectorAll('thead th')].map(
      (h) => h.textContent
    );
    expect(heads).toEqual([
      'Kind',
      '5 h5-hour window',
      'share',
      '7 d7 days',
      'share'
    ]);
  });

  it('hides the shares below the sm breakpoint', () => {
    const { container } = mount(kinds(desk()));
    for (const h of container.querySelectorAll('thead th')) {
      if (h.textContent === 'share')
        expect(h.className).toContain('max-sm:hidden');
    }
  });

  it('notes when implement and attended cannot be told apart', () => {
    expect(mount(kinds(desk())).container.textContent).not.toContain(
      "can't be told apart"
    );
    cleanup();
    const s = kinds(desk());
    s.data.hostMetrics = [];
    const text = mount(s).container.textContent ?? '';
    expect(text).toContain("Implement and attended can't be told apart yet");
  });

  it('footnotes that background includes planning', () => {
    expect(mount(kinds(desk())).container.textContent).toContain(
      "Background includes planning runs: telemetry can't tell them apart."
    );
  });

  it('keeps the loading, error and empty states', () => {
    const loading = desk();
    loading.data.usageHours = null;
    expect(mount(loading).container.textContent).toContain(
      'Loading the hourly usage'
    );
    cleanup();
    const failed = desk();
    failed.data.usageHours = null;
    failed.errors.set('usageHours', { code: 'network', message: 'down' });
    expect(mount(failed).container.textContent).toContain(
      "usage_hours table couldn't load"
    );
    cleanup();
    const empty = desk();
    empty.data.usageHours = [];
    expect(mount(empty).container.textContent).toContain('No hourly usage yet');
  });
});
