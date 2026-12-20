import { describe, expect, it } from 'vitest';

import type { SuggestionCardRow } from '../../supabase';
import { model } from '../model';

import { NOW, filled, issue } from './fixtures';
import {
  reelOf,
  reelOrder,
  reelPresses,
  reelStep,
  shotUrl,
  stageCard
} from './reel';

const BUCKET =
  'https://x.supabase.co/storage/v1/object/public/suggestion-shots';

const row = (
  ticket: string,
  over: Partial<SuggestionCardRow> = {}
): SuggestionCardRow => ({
  ticket,
  reel_on: '2026-10-29',
  kind: 'ui',
  area: 'desk',
  wild: false,
  title: `Card of ${ticket}`,
  why: 'Because',
  before_path: `2026-10-29/${ticket}-before.png`,
  after_path: `2026-10-29/${ticket}-after.png`,
  diff: null,
  created_at: '2026-10-29T06:00:00Z',
  ...over
});

/** The filled desk with an accepted idea, and cards for today and an earlier day */
const desk = (rows: SuggestionCardRow[]) => {
  const s = filled();
  s.data.ideas = [
    ...(s.data.ideas ?? []),
    issue('COD-52', { labels: ['agent:ready'] }),
    issue('COD-53')
  ];
  s.data.suggestionCards = { rows, bucket: BUCKET };
  return s;
};

const reel = (rows: SuggestionCardRow[]) => {
  const s = desk(rows);
  return reelOf(model(s, NOW), s, NOW);
};

describe('shotUrl', () => {
  it('joins the bucket and the encoded path, and is null without a path', () => {
    expect(shotUrl(BUCKET, '2026-10-29/COD-1 a.png')).toBe(
      `${BUCKET}/2026-10-29/COD-1%20a.png`
    );
    expect(shotUrl(BUCKET, null)).toBeNull();
  });
});

describe('reelOf', () => {
  it('joins a card with its ticket and builds its image URLs', () => {
    const r = reel([row('COD-50', { after_path: null, wild: true })]);
    expect(r.today[0]).toMatchObject({
      ticket: 'COD-50',
      title: 'Title of COD-50',
      kind: 'ui',
      area: 'desk',
      wild: true,
      before: `${BUCKET}/2026-10-29/COD-50-before.png`,
      after: null,
      state: { kind: 'deciding' }
    });
  });

  it('shows an open idea without a card as a text card on the day it was filed', () => {
    const r = reel([]);
    expect(r.today).toEqual([]);
    expect(r.earlier.map((c) => [c.ticket, c.kind, c.day])).toEqual([
      ['COD-50', 'text', '2026-10-01'],
      ['COD-53', 'text', '2026-10-01']
    ]);
  });

  it('leaves out a decided idea without a card, and a card without its ticket', () => {
    const r = reel([row('COD-99')]);
    expect(reelOrder(r).map((c) => c.ticket)).not.toContain('COD-99');
    expect(reelOrder(r).map((c) => c.ticket)).not.toContain('COD-52');
  });

  it('reads the state from the ticket: deciding, yes with its agent state, no with its word', () => {
    const r = reel([
      row('COD-50'),
      row('COD-51', { reel_on: '2026-10-20' }),
      row('COD-52', { kind: 'code', diff: '+a', before_path: null })
    ]);
    const by = new Map(reelOrder(r).map((c) => [c.ticket, c]));
    expect(by.get('COD-50')?.state).toEqual({ kind: 'deciding' });
    expect(by.get('COD-51')?.state).toEqual({
      kind: 'no',
      word: 'not worth it'
    });
    expect(by.get('COD-52')).toMatchObject({
      kind: 'code',
      diff: '+a',
      state: { kind: 'yes', label: 'ready' }
    });
  });

  it('puts today first, those to decide first, then earlier days newest first', () => {
    const r = reel([
      row('COD-52'),
      row('COD-50'),
      row('COD-51', { reel_on: '2026-10-20' }),
      row('COD-53', { reel_on: '2026-10-25' })
    ]);
    expect(r.today.map((c) => c.ticket)).toEqual(['COD-50', 'COD-52']);
    expect(r.earlier.map((c) => c.ticket)).toEqual(['COD-53', 'COD-51']);
  });
});

describe('stageCard and reelStep', () => {
  const r = reel([
    row('COD-52'),
    row('COD-50'),
    row('COD-53', { reel_on: '2026-10-25' })
  ]);

  it('stages the named card, else the first to decide', () => {
    expect(stageCard(r, 'COD-53')?.ticket).toBe('COD-53');
    expect(stageCard(r, null)?.ticket).toBe('COD-50');
    expect(stageCard(r, 'COD-404')?.ticket).toBe('COD-50');
  });

  it('steps through the reel and stops at either end', () => {
    expect(reelStep(r, 'COD-50', 1)?.ticket).toBe('COD-52');
    expect(reelStep(r, 'COD-52', 1)?.ticket).toBe('COD-53');
    expect(reelStep(r, 'COD-53', 1)).toBeNull();
    expect(reelStep(r, 'COD-50', -1)).toBeNull();
  });
});

describe('reelPresses', () => {
  it('opens the ticket in Linear for every button', () => {
    const card = reel([row('COD-50')]).today[0];
    const open = {
      kind: 'url',
      url: 'https://linear.app/codeware/issue/COD-50'
    };
    const p = reelPresses(card);
    expect(p.yes).toEqual(open);
    expect(p.no('later')).toEqual(open);
    expect(p.comment).toEqual(open);
  });
});
