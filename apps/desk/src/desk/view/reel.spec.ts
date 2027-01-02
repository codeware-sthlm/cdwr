import { describe, expect, it } from 'vitest';

import type { ChatThreadRow, SuggestionCardRow } from '../../supabase';
import { dayLabel } from '../format';
import { model } from '../model';
import type { SuggestNext } from '../types';

import { NOW, filled, issue } from './fixtures';
import {
  type Reel,
  type ReelState,
  filmstrip,
  nextReelLine,
  reelOf,
  reelOrder,
  reelPresses,
  reelStep,
  screeningDay,
  screenings,
  shotUrl,
  stageCard,
  stageOf,
  threadOf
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
  area: null,
  lane: 'desk',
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

const thread = (
  id: string,
  title: string,
  at = '2026-10-29T08:00:00Z'
): ChatThreadRow => ({
  id,
  title,
  status: 'open',
  labels: [],
  created_at: at,
  updated_at: at,
  reopened_at: null
});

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
      lane: 'desk',
      area: null,
      wild: true,
      before: `${BUCKET}/2026-10-29/COD-50-before.png`,
      after: null,
      state: { kind: 'deciding' }
    });
  });

  it('reads the lane of a card, and the area of an old one that has none', () => {
    const r = reel([
      row('COD-50', { lane: 'admin' }),
      row('COD-52', { lane: null, area: 'cms' }),
      row('COD-51', { lane: 'elsewhere' })
    ]);
    const card = (ticket: string) =>
      [...r.today, ...r.earlier].find((c) => c.ticket === ticket);
    expect(card('COD-50')).toMatchObject({ lane: 'admin', area: null });
    expect(card('COD-52')).toMatchObject({ lane: null, area: 'cms' });
    expect(card('COD-51')?.lane).toBeNull();
    expect(card('COD-53')).toMatchObject({ lane: null, area: null });
  });

  it('falls back to the ticket idea label for the lane, and a row lane wins', () => {
    const s = desk([
      row('COD-50', { lane: 'desk' }),
      row('COD-52', { lane: null, area: 'cms' })
    ]);
    s.data.ideas = (s.data.ideas ?? []).map((i) =>
      i.id === 'COD-50' || i.id === 'COD-52' || i.id === 'COD-53'
        ? { ...i, labels: [...i.labels, 'idea:admin'] }
        : i
    );
    const r = reelOf(model(s, NOW), s, NOW);
    const card = (ticket: string) =>
      [...r.today, ...r.earlier].find((c) => c.ticket === ticket);
    expect(card('COD-53')).toMatchObject({ kind: 'text', lane: 'admin' });
    expect(card('COD-52')?.lane).toBe('admin');
    expect(card('COD-50')?.lane).toBe('desk');
    const tickets = screenings(r, 'all', '2026-10-29', 'admin').days.flatMap(
      (d) => d.rows.map((x) => x.ticket)
    );
    expect(tickets).toContain('COD-53');
    expect(tickets).not.toContain('COD-50');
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

  it('takes the discard word that comes first in the comment, not a device name after it', () => {
    const s = desk([row('COD-51', { reel_on: '2026-10-20' })]);
    s.ideaReasons.set(
      'COD-51',
      '**Agent: declined on the desk** already decided (later-mac)'
    );
    const by = new Map(
      reelOrder(reelOf(model(s, NOW), s, NOW)).map((c) => [c.ticket, c])
    );
    expect(by.get('COD-51')?.state).toEqual({
      kind: 'no',
      word: 'already decided'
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

  describe('stageOf', () => {
    const deciding: ReelState = { kind: 'deciding' };
    const no: ReelState = { kind: 'no', word: null };
    // COD-50 and COD-52 today, COD-53 earlier, every one to decide
    const all = [...r.today, ...r.earlier].map((c) => ({
      ...c,
      state: deciding
    }));
    const three: Reel = { today: all.slice(0, 2), earlier: all.slice(2) };
    const decide = (...tickets: string[]): Reel => ({
      today: three.today.map((c) =>
        tickets.includes(c.ticket) ? { ...c, state: no } : c
      ),
      earlier: three.earlier.map((c) =>
        tickets.includes(c.ticket) ? { ...c, state: no } : c
      )
    });

    it('stages the card the hash names, even a new one', () => {
      expect(stageOf(three, 'COD-52', new Set(['COD-52']))?.ticket).toBe(
        'COD-52'
      );
    });

    it('skips a new card sorted first', () => {
      expect(stageOf(three, null, new Set(['COD-50']))?.ticket).toBe('COD-52');
    });

    it('moves to the next seen card to decide when the staged one is decided', () => {
      expect(stageOf(decide('COD-50'), null, new Set(['COD-53']))?.ticket).toBe(
        'COD-52'
      );
    });

    it('keeps the first seen card when every seen card is decided, else the reel’s first', () => {
      // COD-53 is new and still to decide, yet never takes the stage unprompted
      expect(
        stageOf(decide('COD-50', 'COD-52'), null, new Set(['COD-53']))?.ticket
      ).toBe('COD-50');
      // Nothing seen: as stageCard
      expect(
        stageOf(three, null, new Set(['COD-50', 'COD-52', 'COD-53']))?.ticket
      ).toBe('COD-50');
    });

    it('treats a hash ticket outside the reel as none', () => {
      expect(stageOf(three, 'COD-404', new Set(['COD-50']))?.ticket).toBe(
        'COD-52'
      );
    });
  });
});

describe('screeningDay', () => {
  it('names today and yesterday, and dates the rest', () => {
    expect(screeningDay('2026-12-20', '2026-12-20')).toBe(
      `Today · ${dayLabel('2026-12-20')}`
    );
    expect(screeningDay('2026-12-19', '2026-12-20')).toBe(
      `Yesterday · ${dayLabel('2026-12-19')}`
    );
    expect(screeningDay('2026-12-18', '2026-12-20')).toBe(
      dayLabel('2026-12-18')
    );
    expect(screeningDay('2026-12-31', '2027-01-01')).toBe(
      `Yesterday · ${dayLabel('2026-12-31')}`
    );
  });
});

describe('filmstrip', () => {
  it("shows today's cards, and the earlier ones as the rest", () => {
    const r = reel([row('COD-50'), row('COD-51', { reel_on: '2026-10-20' })]);
    const strip = filmstrip(r, '2026-10-29');
    expect(strip.label).toBe(`Today · ${dayLabel('2026-10-29')}`);
    expect(strip.cards.map((c) => c.ticket)).toEqual(['COD-50']);
    expect(strip.rest.map((c) => c.ticket)).toContain('COD-51');
    expect(strip.rest.every((c) => c.day < '2026-10-29')).toBe(true);
  });

  it('shows the newest day with cards when today has none', () => {
    const r = reel([
      row('COD-50', { reel_on: '2026-10-28' }),
      row('COD-52', { reel_on: '2026-10-28' }),
      row('COD-51', { reel_on: '2026-10-20' })
    ]);
    const strip = filmstrip({ ...r, today: [] }, '2026-10-29');
    expect(strip.label).toBe(`Yesterday · ${dayLabel('2026-10-28')}`);
    expect(strip.cards.every((c) => c.day === '2026-10-28')).toBe(true);
    expect(strip.cards.length).toBeGreaterThan(0);
    expect(strip.rest.every((c) => c.day !== '2026-10-28')).toBe(true);
  });

  it('keeps the cards of the lane, with the status filter, and none without a lane', () => {
    const l = reel([
      row('COD-50', { lane: 'admin' }),
      row('COD-52', { lane: 'desk' }),
      row('COD-51', { lane: null, area: 'cms' })
    ]);
    const tickets = (s: ReturnType<typeof screenings>) =>
      s.days.flatMap((d) => d.rows.map((x) => x.ticket));
    expect(tickets(screenings(l, 'all', '2026-10-29', 'admin'))).toEqual([
      'COD-50'
    ]);
    expect(screenings(l, 'all', '2026-10-29', 'admin').counts.all).toBe(1);
    expect(tickets(screenings(l, 'yes', '2026-10-29', 'desk'))).toEqual([
      'COD-52'
    ]);
    expect(tickets(screenings(l, 'no', '2026-10-29', 'desk'))).toEqual([]);
    expect(tickets(screenings(l, 'all', '2026-10-29', 'site'))).toEqual([]);
    expect(tickets(screenings(l, 'all', '2026-10-29', null))).toContain(
      'COD-51'
    );
  });

  it('is empty for an empty reel', () => {
    expect(filmstrip({ today: [], earlier: [] }, '2026-10-29')).toEqual({
      label: '',
      cards: [],
      rest: []
    });
  });
});

describe('screenings', () => {
  const r = reel([
    row('COD-50', { reel_on: '2026-10-29' }),
    row('COD-52', { reel_on: '2026-10-29' }),
    row('COD-51', { reel_on: '2026-10-28' })
  ]);

  it('groups by day, newest first, with how many of each day are decided', () => {
    const s = screenings(r, 'all', '2026-10-29');
    expect(s.total).toBe(4);
    expect(s.counts).toEqual({ all: 4, open: 2, yes: 1, no: 1 });
    expect(s.days.map((d) => [d.label, d.decided, d.total])).toEqual([
      [`Today · ${dayLabel('2026-10-29')}`, 1, 2],
      [`Yesterday · ${dayLabel('2026-10-28')}`, 1, 1],
      [dayLabel('2026-10-01'), 0, 1]
    ]);
  });

  it('says what each card came to: open, yes with its ticket, no with its word', () => {
    const rows = screenings(r, 'all', '2026-10-29').days.flatMap((d) => d.rows);
    expect(rows.map((x) => [x.ticket, x.outcome])).toEqual([
      ['COD-50', 'open'],
      ['COD-52', 'yes · COD-52'],
      ['COD-51', 'no · not worth it'],
      ['COD-53', 'open']
    ]);
  });

  it('keeps the rows of the filter, and drops a day left without any', () => {
    const s = screenings(r, 'no', '2026-10-29');
    expect(s.days.map((d) => d.rows.map((x) => x.ticket))).toEqual([
      ['COD-51']
    ]);
    // Counts and decided do not follow the filter
    expect(s.counts.all).toBe(4);
    expect(screenings(r, 'open', '2026-10-29').days[0].decided).toBe(1);
  });

  it('is empty for an empty reel', () => {
    expect(screenings({ today: [], earlier: [] }, 'all', '2026-10-29')).toEqual(
      {
        total: 0,
        counts: { all: 0, open: 0, yes: 0, no: 0 },
        days: []
      }
    );
  });
});

describe('reelPresses', () => {
  const open = {
    kind: 'url',
    url: 'https://linear.app/codeware/issue/COD-50'
  };

  const ask = {
    kind: 'ask',
    text: 'Question about COD-50 "Title of COD-50": '
  };

  it('opens the ticket in Linear for Yes and No without commands, and asks in the chat', () => {
    const card = reel([row('COD-50')]).today[0];
    const p = reelPresses(card, false);
    expect(p.yes).toEqual(open);
    expect(p.no('later')).toEqual(open);
    expect(p.linear).toEqual(open);
    expect(p.ask).toEqual(ask);
    expect(p.thread).toBeNull();
  });

  it('sends Yes and a No word as commands, and opens the ticket for a bare No', () => {
    const card = reel([row('COD-50')]).today[0];
    const p = reelPresses(card, true);
    expect(p.yes).toEqual({ kind: 'idea-accept', ticket: 'COD-50' });
    expect(p.no('later')).toEqual({
      kind: 'idea-decline',
      ticket: 'COD-50',
      word: 'later'
    });
    expect(p.no(null)).toEqual(open);
    expect(p.linear).toEqual(open);
    expect(p.ask).toEqual(ask);
  });

  it('opens the card’s thread when it has one', () => {
    const s = desk([row('COD-50')]);
    s.data.chatThreads = [thread('t-1', 'Question about COD-50 "x": why')];
    const card = reelOf(model(s, NOW), s, NOW).today[0];
    expect(reelPresses(card, false).thread).toEqual({
      kind: 'chat-thread',
      thread: 't-1'
    });
  });
});

describe('threadOf', () => {
  it('takes the thread with the newest message naming the ticket first, whatever the list order', () => {
    const threads = [
      thread('a', 'Question about COD-500 "Other"', '2026-10-29T09:30:00Z'),
      thread('c', 'Read cod-50 and propose a rewrite'),
      thread('b', 'Question about COD-50 "Mine": why', '2026-10-29T09:00:00Z'),
      thread(
        'e',
        'Question about COD-60 "Follow up on COD-50"',
        '2026-10-29T09:45:00Z'
      )
    ];
    expect(threadOf(threads, 'COD-50')).toEqual({
      id: 'b',
      title: 'Question about COD-50 "Mine": why',
      at: '2026-10-29T09:00:00Z'
    });
    expect(threadOf(threads.slice(0, 2), 'COD-50')?.id).toBe('c');
    expect(threadOf(threads, 'COD-5')).toBeNull();
    expect(threadOf([thread('d', 'XCOD-50 is not it')], 'COD-50')).toBeNull();
  });

  it('gives every card no thread before the threads load', () => {
    const s = desk([row('COD-50')]);
    s.data.chatThreads = null;
    expect(reelOf(model(s, NOW), s, NOW).today[0].thread).toBeNull();
  });
});

describe('a card’s command', () => {
  const stateOf = (s: ReturnType<typeof desk>) =>
    reelOrder(reelOf(model(s, NOW), s, NOW)).find((c) => c.ticket === 'COD-50')
      ?.command;

  it('is idle without a command or a note', () => {
    expect(stateOf(desk([row('COD-50')]))).toEqual({ phase: 'idle', note: '' });
  });

  it('is sending while the request is in flight, with a note from the desk kept', () => {
    const s = desk([row('COD-50')]);
    s.controls.ideaSending.add('COD-50');
    s.controls.ideaNotes.set('COD-50', 'earlier failure');
    expect(stateOf(s)).toEqual({ phase: 'sending', note: 'earlier failure' });
  });

  it('follows the newest command row: pending, applied, or refused with its note', () => {
    const at = new Date(NOW.getTime() - 60_000).toISOString();
    const withRow = (status: string, note: string | null) => {
      const s = desk([row('COD-50')]);
      s.data.deskCommands = [
        {
          id: 1,
          at,
          host: 'nuc',
          kind: 'idea-accept',
          args: { ticket: 'COD-50' },
          actor: 'desk',
          status,
          applied_at: status === 'pending' ? null : at,
          note
        }
      ] as typeof s.data.deskCommands;
      return s;
    };
    expect(stateOf(withRow('pending', null))).toEqual({
      phase: 'pending',
      note: ''
    });
    expect(stateOf(withRow('applied', null))).toEqual({
      phase: 'applied',
      note: ''
    });
    expect(stateOf(withRow('refused', 'not an idea'))).toEqual({
      phase: 'idle',
      note: 'not an idea'
    });
  });
});

describe('nextReelLine', () => {
  const next = (over: Partial<SuggestNext>): SuggestNext => ({
    state: 'due',
    next: '2026-10-29',
    hour: 6,
    open: null,
    cards: null,
    lanes: null,
    text: 'due',
    ...over
  });

  it('is nothing from a host that does not report it', () => {
    expect(nextReelLine(null, NOW)).toBeNull();
  });

  it('says the reel comes today after the hour, with the room it has', () => {
    expect(nextReelLine(next({ open: 3, cards: 2 }), NOW)).toBe(
      'Next reel today after 06:00 · up to 2 new'
    );
    expect(
      nextReelLine(next({ state: 'early', hour: 9, open: 4, cards: 1 }), NOW)
    ).toBe('Next reel today after 09:00 · up to 1 new');
  });

  it('leaves the room out when no read of Linear says it', () => {
    expect(nextReelLine(next({}), NOW)).toBe('Next reel today after 06:00');
  });

  it('says tomorrow for a reel done today', () => {
    expect(nextReelLine(next({ state: 'done', next: '2026-10-30' }), NOW)).toBe(
      'Next reel tomorrow after 06:00'
    );
  });

  it('names the date when the next reel is further out', () => {
    expect(nextReelLine(next({ state: 'done', next: '2026-11-02' }), NOW)).toBe(
      `Next reel ${dayLabel('2026-11-02')} after 06:00`
    );
  });

  it('names the day from the next date for early and due too', () => {
    expect(
      nextReelLine(next({ next: '2026-10-30', open: 3, cards: 2 }), NOW)
    ).toBe('Next reel tomorrow after 06:00 · up to 2 new');
    expect(
      nextReelLine(next({ state: 'early', next: '2026-11-02' }), NOW)
    ).toBe(`Next reel ${dayLabel('2026-11-02')} after 06:00`);
  });

  it('does not call a stale date today', () => {
    expect(nextReelLine(next({ next: '2026-10-30' }), NOW)).toBe(
      'Next reel tomorrow after 06:00'
    );
    expect(nextReelLine(next({ state: 'done', next: '2026-10-28' }), NOW)).toBe(
      'Next reel today after 06:00'
    );
  });

  it('leaves the room out of a done reel', () => {
    expect(
      nextReelLine(
        next({ state: 'done', next: '2026-10-30', open: 3, cards: 2 }),
        NOW
      )
    ).toBe('Next reel tomorrow after 06:00');
  });

  it('says why a skipped day has no reel and when the next try is', () => {
    expect(
      nextReelLine(
        next({ state: 'skipped', next: '2026-10-30', open: 7, cards: 0 }),
        NOW
      )
    ).toBe(
      'No new reel today: 7 ideas were open at 06:00 · next try tomorrow after 06:00'
    );
    expect(
      nextReelLine(
        next({ state: 'skipped', next: '2026-11-02', open: null, cards: null }),
        NOW
      )
    ).toBe(
      `No new reel today: ideas were open at 06:00 · next try ${dayLabel('2026-11-02')} after 06:00`
    );
  });

  it('says every lane was full on a skipped day with lanes', () => {
    expect(
      nextReelLine(
        next({
          state: 'skipped',
          next: '2026-10-30',
          open: 15,
          cards: 0,
          lanes: [
            { lane: 'desk', open: 5, quota: 5 },
            { lane: 'admin', open: 5, quota: 5 },
            { lane: 'site', open: 5, quota: 5 },
            { lane: 'code', open: 0, quota: 0 }
          ]
        }),
        NOW
      )
    ).toBe(
      'desk 5/5 · admin 5/5 · site 5/5 · No new reel today: every lane was full at 06:00 · next try tomorrow after 06:00'
    );
  });

  it('puts each lane against its quota before the line, leaving out a lane with no quota', () => {
    expect(
      nextReelLine(
        next({
          open: 7,
          cards: 8,
          lanes: [
            { lane: 'desk', open: 3, quota: 5 },
            { lane: 'admin', open: 5, quota: 5 },
            { lane: 'site', open: 0, quota: 5 },
            { lane: 'code', open: 4, quota: 0 }
          ]
        }),
        NOW
      )
    ).toBe(
      'desk 3/5 · admin 5/5 · site 0/5 · Next reel today after 06:00 · up to 8 new'
    );
    expect(
      nextReelLine(
        next({
          state: 'done',
          next: '2026-10-30',
          open: 0,
          cards: 0,
          lanes: [{ lane: 'desk', open: 0, quota: 5 }]
        }),
        NOW
      )
    ).toBe('desk 0/5 · Next reel tomorrow after 06:00');
  });

  it('says when the suggestions are off', () => {
    expect(nextReelLine(next({ state: 'off', next: null }), NOW)).toBe(
      'Suggestions are off'
    );
  });

  it('says when Linear did not answer', () => {
    expect(nextReelLine(next({ state: 'unavailable' }), NOW)).toBe(
      'Next reel unknown: Linear did not answer'
    );
  });
});
