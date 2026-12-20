import { describe, expect, it } from 'vitest';

import { model } from '../model';
import { PAGES, createState } from '../state';

import { NOW, filled } from './fixtures';
import { PAGE_TITLE, navCounts, pageOf } from './nav';

describe('navCounts: Activity', () => {
  const m = model(createState(), NOW);
  const tenants = { kind: 'loading' } as const;
  const row = (when: string, actor = 'agent') => ({
    when,
    ticket: 'COD-1',
    actor,
    change: 'moved it'
  });
  const feed = (rows: ReturnType<typeof row>[]) => ({
    updated: '2026-10-29 12:00',
    header: '',
    dropped: '',
    rows
  });
  const mark = Date.parse('2026-10-29T10:00:00');
  const count = (activity: ReturnType<typeof feed> | null, at: number | null) =>
    navCounts(m, [], tenants, { activity, mark: at }).activity;

  it('warns with the agent rows newer than the mark', () => {
    const rows = feed([
      row('2026-10-29 09:00'),
      row('2026-10-29 10:30'),
      row('2026-10-29 11:00', 'scheduler'),
      row('2026-10-29 11:30', 'Håkan')
    ]);
    expect(count(rows, mark)).toEqual({ text: '2', tone: 'warn' });
  });

  it('shows none at zero, while loading, or with no mark', () => {
    const rows = feed([row('2026-10-29 10:00')]);
    expect(count(rows, mark)).toBeUndefined();
    expect(count(null, mark)).toBeUndefined();
    expect(count(rows, null)).toBeUndefined();
    expect(navCounts(m, [], tenants).activity).toBeUndefined();
  });

  it('caps at 99+', () => {
    const many = (n: number) =>
      feed(Array.from({ length: n }, () => row('2026-10-29 11:00')));
    expect(count(many(99), mark)?.text).toBe('99');
    expect(count(many(100), mark)?.text).toBe('99+');
  });
});

describe('navCounts: Cinema', () => {
  const tenants = { kind: 'loading' } as const;

  it('counts the ideas still to decide, and shows none at zero', () => {
    const m = model(filled(), NOW);
    expect(m.ideasPending.length).toBeGreaterThan(0);
    expect(navCounts(m, [], tenants).cinema).toEqual({
      text: String(m.ideasPending.length),
      tone: 'muted'
    });
    const s = filled();
    s.data.ideas = [];
    expect(navCounts(model(s, NOW), [], tenants).cinema).toBeUndefined();
  });
});

describe('pageOf', () => {
  it('lights the Queue row for the tree', () => {
    expect(pageOf('tree')).toBe('queue');
  });

  it.each(PAGES)('keeps %s as itself', (page) => {
    expect(pageOf(page)).toBe(page);
  });

  it('titles every page', () => {
    expect(Object.keys(PAGE_TITLE)).toEqual([...PAGES]);
  });
});
