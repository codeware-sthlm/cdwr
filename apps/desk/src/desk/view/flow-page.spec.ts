import { describe, expect, it } from 'vitest';

import { DAY_MS } from '../format';

import type { FlowFinding, FlowView } from './flow';
import {
  dayMarks,
  durationText,
  findingAction,
  flowWidgets,
  openFlowFindings,
  stockholmStamp,
  timeX,
  timelineShown,
  weekLabel
} from './flow-page';

// A Wednesday, 11:00 in Stockholm (CET)
const NOW = new Date('2026-12-09T10:00:00Z');

const finding = (
  rule: FlowFinding['rule'],
  id = `flow-${rule}:flow:abcd1234`
): FlowFinding => ({
  id,
  rule,
  title: rule,
  fix: 'fix',
  why: 'because',
  tickets: ['COD-2', 'COD-1']
});

const view = (over: Partial<FlowView> = {}): FlowView => ({
  summary: { done: 82, leadMs: 72e5, pickupMs: 36e4, busy: 0.2 },
  hours: [],
  stays: [],
  reasons: [],
  weeks: [
    { start: 0, done: 74, leadMs: null },
    { start: 1, done: 82, leadMs: null }
  ],
  rows: [],
  lanes: { nuc: [], attended: [] },
  nights: [],
  findings: [],
  ...over
});

describe('durationText', () => {
  it.each([
    [null, '–'],
    [1000, '< 1 min'],
    [6 * 6e4, '6 min'],
    [72e5, '2.0 h'],
    [95 * 6e4, '1.6 h']
  ])('writes %s as %s', (ms, text) => {
    expect(durationText(ms)).toBe(text);
  });
});

describe('openFlowFindings', () => {
  it('hides the findings a dismissal names', () => {
    const a = finding('plans');
    const b = finding('rerun');
    expect(
      openFlowFindings([a, b], [{ finding_id: a.id }]).map((f) => f.rule)
    ).toEqual(['rerun']);
    expect(openFlowFindings([a, b], null)).toHaveLength(2);
  });
});

describe('findingAction', () => {
  it('gives each rule its one action', () => {
    expect(findingAction(finding('plans')).kind).toBe('needs');
    expect(findingAction(finding('rerun')).kind).toBe('needs');
    expect(findingAction(finding('slower')).kind).toBe('hours');
    expect(
      findingAction({ ...finding('attended'), tickets: ['COD-1'] })
    ).toEqual({
      kind: 'copy',
      label: 'Copy command',
      text: 'cdwr agent attend COD-1'
    });
  });
});

describe('flowWidgets', () => {
  it('reads green with no finding', () => {
    const w = flowWidgets(view(), []);
    expect(w.map((x) => x.tone)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(w.map((x) => x.value)).toEqual([
      '82 tickets',
      '2.0 h median',
      '6 min median',
      '20 % of 7 days'
    ]);
    expect(w[0].note).toBe('74 in the last full week');
  });

  it('turns the lead time amber only for its own finding', () => {
    expect(
      flowWidgets(view(), [finding('plans'), finding('rerun')]).map(
        (x) => x.tone
      )
    ).toEqual(['ok', 'ok', 'ok', 'ok']);
    const w = flowWidgets(view(), [finding('slower')]);
    expect(w.map((x) => x.tone)).toEqual(['ok', 'warn', 'ok', 'ok']);
    expect(w[1].note).toBe('because');
  });

  it('counts the attended sessions once where they overlap', () => {
    const day = (h: number) => NOW.getTime() - 7 * DAY_MS + h * 36e5;
    const w = flowWidgets(
      view({
        lanes: {
          nuc: [],
          attended: [
            { start: day(0), end: day(12), host: 'mac', ticket: null },
            { start: day(6), end: day(24), host: 'mac', ticket: null }
          ]
        }
      }),
      []
    );
    expect(w[3].note).toBe('attended sessions 14 %');
  });
});

describe('dayMarks', () => {
  it('marks each Stockholm midnight in the window', () => {
    const marks = dayMarks(NOW);
    expect(marks.map((m) => m.label)).toEqual([
      'Thu 3',
      'Fri 4',
      'Sat 5',
      'Sun 6',
      'Mon 7',
      'Tue 8',
      'Wed 9'
    ]);
    expect(stockholmStamp(marks[0].at)).toBe('Thu 3 00:00');
  });
});

describe('timeX', () => {
  it('puts now at the right end and a week ago at the left', () => {
    expect(timeX(NOW.getTime(), NOW, 700)).toBe(700);
    expect(timeX(NOW.getTime() - 7 * DAY_MS, NOW, 700)).toBe(0);
    expect(timeX(NOW.getTime() - 3.5 * DAY_MS, NOW, 700)).toBe(350);
  });
});

describe('timelineShown', () => {
  const rows = Array.from({ length: 15 }, (_, n) => ({
    ticket: `COD-${n}`,
    bars: [],
    done: null,
    last: n
  }));
  it('shows the newest twelve, or all', () => {
    expect(timelineShown(rows, false)).toHaveLength(12);
    expect(timelineShown(rows, true)).toHaveLength(15);
  });
});

describe('weekLabel', () => {
  it('writes the date a week starts on', () => {
    expect(weekLabel(Date.parse('2026-12-06T23:00:00Z'))).toBe('7 Dec');
  });
});
