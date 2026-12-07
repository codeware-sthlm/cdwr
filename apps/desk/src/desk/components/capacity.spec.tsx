// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RunsPayload } from '../../supabase';
import { model } from '../model';
import { type DeskState, createState } from '../state';
import type { QueueView } from '../types';
import { NOW, filled, hostSample, runs, view } from '../view/fixtures';

import { CpuDay, EffortMeter, PrsMeter, percent } from './capacity';

afterEach(cleanup);

const jobWith = (
  over: Partial<NonNullable<RunsPayload['job']>>,
  limit?: QueueView['limit']
): DeskState => {
  const s = filled();
  const base = runs(limit ? view({ limit }) : view());
  s.data.runs = { ...base, job: base.job && { ...base.job, ...over } };
  return s;
};

const prs = (s: DeskState) => {
  const onOpen = vi.fn();
  const { container } = render(<PrsMeter m={model(s, NOW)} onOpen={onOpen} />);
  const button = container.querySelector('[data-w="limit"]') as HTMLElement;
  return { container, button, onOpen, text: container.textContent ?? '' };
};

const effort = (s: DeskState) => {
  const { container } = render(<EffortMeter m={model(s, NOW)} />);
  return {
    container,
    meter: container.firstElementChild as HTMLElement,
    text: container.textContent ?? '',
    value: container.querySelector('.cap-v')?.textContent
  };
};

describe('percent', () => {
  it('rounds a share to a whole percent', () => {
    expect(percent(0.4)).toBe('40%');
    expect(percent(0.975)).toBe('98%');
    expect(percent(1.5)).toBe('150%');
  });
});

describe('PrsMeter', () => {
  it('shows the PRs in flight against the limit, with the free slots', () => {
    const c = prs(filled());
    expect(c.text).toContain('Agent PRs in flight');
    expect(c.container.querySelector('.cap-v')?.textContent).toBe('2 / 5');
    expect(c.text).toContain('3 slots free · merges free a slot live');
    expect(c.button.getAttribute('data-tone')).toBe('neutral');
    const bar = screen.getByRole('progressbar', {
      name: 'Agent PRs in flight'
    });
    const fill = bar.querySelector<HTMLElement>(
      '[data-slot="progress-indicator"]'
    );
    expect(fill?.style.transform).toBe('translateX(-60%)');
  });

  it('turns amber one below the limit and says when no slot is free', () => {
    const one = prs(jobWith({}, { used: 4, max: 5 }));
    expect(one.text).toContain('1 slot free · merges free a slot live');
    expect(one.button.getAttribute('data-tone')).toBe('warn');
    cleanup();
    const full = prs(jobWith({}, { used: 5, max: 5 }));
    expect(full.text).toContain('no slot free');
    expect(full.text).not.toContain('slots free');
    expect(full.button.getAttribute('data-tone')).toBe('warn');
  });

  it('shows a dash while the runs load', () => {
    const c = prs(createState());
    expect(c.container.querySelector('.cap-v')?.textContent).toBe('–');
    expect(c.text).not.toContain('slot');
  });

  it('opens on a click', () => {
    const c = prs(filled());
    fireEvent.click(c.button);
    expect(c.onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('EffortMeter', () => {
  it.each([
    [23, '57%', 'ok'],
    [32, '80%', 'warn'],
    [40, '100%', 'bad']
  ])('shows an effort of %d dollars as %s, tone %s', (spent, value, tone) => {
    const c = effort(jobWith({ effort: { spent, cap: 40 } }));
    expect(c.value).toBe(value);
    expect(c.meter.getAttribute('data-tone')).toBe(tone);
    expect(c.text).toContain(
      `$${spent} of the $40 cap · simulated, nothing billed · resets 00:00`
    );
  });

  it('says the effort is not published yet when the job line has none', () => {
    const c = effort(filled());
    expect(c.text).toContain(
      'not published yet: the scheduler sends it after its next deploy'
    );
    expect(c.value).toBe('–');
  });

  it('shows a dash while the runs load', () => {
    const c = effort(createState());
    expect(c.value).toBe('–');
    expect(c.text).not.toContain('not published');
  });
});

describe('CpuDay', () => {
  const day = (s: DeskState) => render(<CpuDay m={model(s, NOW)} />).container;

  it('draws the stats and peak, but only from two samples', () => {
    const c = day(filled());
    expect(c.textContent).toContain('nuc CPU, 24 h · shaded = agent runs');
    expect(c.querySelector('.cap-stats')?.textContent).toBe(
      'in runs avg 25% · peak 25%'
    );
    expect(c.textContent).not.toContain('idle 25%');
    expect(c.textContent).toContain('Peak during COD-1 at ');
    expect(c.querySelector('polyline')).not.toBeNull();
    cleanup();
    const one = filled();
    one.data.hostMetrics = [hostSample(0)];
    const few = day(one);
    expect(few.innerHTML).toBe('');
  });
});
