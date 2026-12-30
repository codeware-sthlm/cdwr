import { describe, expect, it } from 'vitest';

import type { DeckLaterRow } from '../../supabase';
import type { NotReadyRow } from '../types';

import {
  type OrderInput,
  STALE_DAYS,
  deckOf,
  notReadyOrder,
  pileNote,
  whyMissing
} from './deck';

const now = new Date('2026-12-26T10:00:00Z');

const row = (ticket: string, over: Partial<NotReadyRow> = {}): NotReadyRow => ({
  ticket,
  title: `Title ${ticket}`,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-20T00:00:00Z',
  parent: null,
  blockers: [],
  why: null,
  asks: null,
  sentry: false,
  details: null,
  ...over
});

const input = (over: Partial<OrderInput> = {}): OrderInput => ({
  review: null,
  refinements: [],
  sentry: [],
  later: [],
  pile: [],
  now,
  ...over
});

const order = (rows: NotReadyRow[], over: Partial<OrderInput> = {}) =>
  notReadyOrder(rows, input(over));

describe('deck', () => {
  const cards = [{ ticket: 'COD-1' }, { ticket: 'COD-2' }, { ticket: 'COD-3' }];

  it('shows the first card not moved, and where it is', () => {
    expect(deckOf(cards, new Set())).toEqual({
      current: cards[0],
      position: 1,
      count: 3,
      prev: null,
      next: 'COD-2',
      hasPrev: false,
      hasNext: true
    });
    expect(deckOf(cards, new Set(['COD-1']))).toEqual({
      current: cards[1],
      position: 1,
      count: 2,
      prev: null,
      next: 'COD-3',
      hasPrev: false,
      hasNext: true
    });
  });

  it('shows the cursor card, and stops at both ends', () => {
    expect(deckOf(cards, new Set(), 'COD-2')).toMatchObject({
      current: cards[1],
      position: 2,
      hasPrev: true,
      hasNext: true
    });
    expect(deckOf(cards, new Set(), 'COD-3')).toMatchObject({
      current: cards[2],
      position: 3,
      hasPrev: true,
      hasNext: false
    });
    expect(deckOf(cards, new Set(), 'COD-1')).toMatchObject({
      prev: null,
      next: 'COD-2',
      hasPrev: false
    });
    expect(deckOf(cards, new Set(), 'COD-3')).toMatchObject({
      prev: 'COD-2',
      next: null
    });
    expect(deckOf(cards, new Set(['COD-2']), 'COD-1').next).toBe('COD-3');
  });

  it('keeps the place when the cursor card is gone from the cards', () => {
    const two = cards.filter((c) => c.ticket !== 'COD-3');
    expect(deckOf(cards, new Set(), 'COD-9', 1).current).toBe(cards[1]);
    // The card at that place is now another one
    expect(
      deckOf(
        cards.filter((c) => c.ticket !== 'COD-2'),
        new Set(),
        'COD-2',
        1
      ).current
    ).toBe(cards[2]);
    // Clamped to the last card
    expect(deckOf(two, new Set(), 'COD-3', 2)).toMatchObject({
      current: cards[1],
      position: 2,
      hasNext: false
    });
    expect(deckOf(cards, new Set(), null, 2).current).toBe(cards[0]);
  });

  it('gives a moved cursor place to the next card, or the previous at the end', () => {
    expect(deckOf(cards, new Set(['COD-2']), 'COD-2')).toMatchObject({
      current: cards[2],
      position: 2,
      count: 2
    });
    expect(deckOf(cards, new Set(['COD-3']), 'COD-3')).toMatchObject({
      current: cards[1],
      position: 2,
      hasNext: false
    });
  });

  it('shows nothing once every card moved', () => {
    expect(
      deckOf(cards, new Set(['COD-1', 'COD-2', 'COD-3']), 'COD-3')
    ).toEqual({
      current: null,
      position: 0,
      count: 0,
      prev: null,
      next: null,
      hasPrev: false,
      hasNext: false
    });
    expect(deckOf([], new Set())).toMatchObject({ current: null, count: 0 });
  });

  it('names the card that comes on show after a move', () => {
    expect(deckOf(cards, new Set(['COD-1']), 'COD-1').current).toBe(cards[1]);
    expect(deckOf(cards, new Set(['COD-2']), 'COD-2').current).toBe(cards[2]);
    expect(deckOf(cards, new Set(['COD-3']), 'COD-3').current).toBe(cards[1]);
  });
});

describe('notReadyOrder', () => {
  it('orders the buckets, oldest created first within one', () => {
    const { cards } = order(
      [
        row('COD-10'),
        row('COD-11', { updatedAt: '2026-10-01T00:00:00Z' }),
        row('COD-12', { why: 'unblocked' }),
        row('COD-13', { why: 'question', createdAt: '2026-12-10T00:00:00Z' }),
        row('COD-14', { why: 'question', createdAt: '2026-11-10T00:00:00Z' }),
        row('COD-15')
      ],
      { review: { stale: [{ ticket: 'COD-15', why: 'Done on main' }] } }
    );
    expect(cards.map((c) => [c.ticket, c.bucket])).toEqual([
      ['COD-14', 1],
      ['COD-13', 1],
      ['COD-12', 4],
      ['COD-15', 5],
      ['COD-11', 6],
      ['COD-10', 7]
    ]);
    expect(cards.map((c) => c.whyFirst)).toEqual([
      'Open question',
      'Open question',
      'Unblocked',
      'Review: Done on main',
      expect.stringMatching(/^Untouched \d+ days$/),
      'Oldest'
    ]);
    expect(cards[3].reviewLine).toBe('Done on main');
    expect(STALE_DAYS).toBe(30);
  });

  it('puts a ticket a refinement flags in the review bucket', () => {
    const { cards } = order([row('COD-1'), row('COD-2'), row('COD-3')], {
      refinements: [
        {
          ticket: 'COD-1',
          validity: { value: 'valid' },
          proposals: [{ kind: 'no-done', state: 'open' }]
        },
        {
          ticket: 'COD-2',
          validity: { value: 'valid' },
          proposals: [{ kind: 'duplicate', state: 'dismissed' }]
        },
        { ticket: 'COD-3', validity: { value: 'obsolete' }, proposals: [] }
      ]
    });
    expect(cards.map((c) => [c.ticket, c.bucket, c.whyFirst])).toEqual([
      ['COD-1', 5, 'Refinement: no definition of done'],
      ['COD-3', 5, 'Refinement: obsolete'],
      ['COD-2', 7, 'Oldest']
    ]);
  });

  it('puts a ticket filed in the last 24 hours after an open question, oldest first', () => {
    const at = (ms: number) => new Date(now.getTime() - ms).toISOString();
    const H = 60 * 60 * 1000;
    const { cards } = order(
      [
        row('COD-1', { createdAt: at(24 * H + 60_000) }),
        row('COD-2', { createdAt: at(23 * H + 59 * 60_000) }),
        row('COD-3', { createdAt: at(1 * H), why: 'unblocked' }),
        row('COD-4', { createdAt: at(2 * H), why: 'question' }),
        row('COD-5', { createdAt: at(5 * H) }),
        row('COD-6', { createdAt: at(30 * H), why: 'unblocked' })
      ],
      { review: { stale: [{ ticket: 'COD-1', why: 'Done on main' }] } }
    );
    expect(cards.map((c) => [c.ticket, c.bucket, c.whyFirst])).toEqual([
      ['COD-4', 1, 'Open question'],
      ['COD-2', 2, 'Filed in the last day'],
      ['COD-5', 2, 'Filed in the last day'],
      ['COD-3', 2, 'Filed in the last day'],
      ['COD-6', 4, 'Unblocked'],
      ['COD-1', 5, 'Review: Done on main']
    ]);
  });

  it('does not file a ticket without a creation date as fresh', () => {
    const { cards } = order([row('COD-1', { createdAt: null })]);
    expect(cards[0].bucket).toBe(7);
  });

  describe('a ticket changed in the last day', () => {
    const at = (ms: number) => new Date(now.getTime() - ms).toISOString();
    const H = 60 * 60 * 1000;

    it('sits after the fresh ones and before the unblocked, newest change first', () => {
      const { cards } = order([
        row('COD-1', { why: 'unblocked' }),
        row('COD-2', { changedAt: at(5 * H) }),
        row('COD-3', { createdAt: at(2 * H) }),
        row('COD-4', { changedAt: at(1 * H) }),
        row('COD-5', { why: 'question', changedAt: at(1 * H) })
      ]);
      expect(cards.map((c) => [c.ticket, c.bucket, c.whyFirst])).toEqual([
        ['COD-5', 1, 'Open question'],
        ['COD-3', 2, 'Filed in the last day'],
        ['COD-4', 3, 'Changed in the last day'],
        ['COD-2', 3, 'Changed in the last day'],
        ['COD-1', 4, 'Unblocked']
      ]);
    });

    it('keeps a ticket filed today in Filed even when it changed', () => {
      const { cards } = order([
        row('COD-1', { createdAt: at(3 * H), changedAt: at(1 * H) })
      ]);
      expect(cards[0]).toMatchObject({
        bucket: 2,
        whyFirst: 'Filed in the last day',
        changedAt: at(1 * H)
      });
    });

    it('lets a change older than a day fall through to its usual bucket', () => {
      const { cards } = order([
        row('COD-1', { changedAt: at(24 * H + 60_000) }),
        row('COD-2', { why: 'unblocked', changedAt: at(30 * H) })
      ]);
      expect(cards.map((c) => [c.ticket, c.bucket])).toEqual([
        ['COD-2', 4],
        ['COD-1', 7]
      ]);
    });

    it('orders equal changes by ticket number', () => {
      const same = at(2 * H);
      const { cards } = order([
        row('COD-9', { changedAt: same }),
        row('COD-3', { changedAt: same })
      ]);
      expect(cards.map((c) => c.ticket)).toEqual(['COD-3', 'COD-9']);
    });

    it('behaves as before without changedAt, or with one that does not parse', () => {
      const { cards } = order([
        row('COD-1'),
        row('COD-2', { changedAt: null }),
        row('COD-3', { changedAt: 'not a date' })
      ]);
      expect(cards.map((c) => [c.bucket, c.changedAt])).toEqual([
        [7, null],
        [7, null],
        [7, 'not a date']
      ]);
    });
  });

  it('drops the pile and sets snoozed tickets apart', () => {
    const later = (over: Partial<DeckLaterRow>): DeckLaterRow => ({
      ticket: 'COD-2',
      until: null,
      seen_updated_at: '2026-12-20T00:00:00Z',
      at: '2026-12-21T00:00:00Z',
      actor: 'desk',
      ...over
    });
    const rows = [row('COD-1'), row('COD-2'), row('COD-3'), row('COD-4')];
    const kept = order(rows, {
      pile: [{ ticket: 'COD-1' }],
      later: [later({}), later({ ticket: 'COD-3', until: '2027-01-05' })]
    });
    expect(kept.cards.map((c) => c.ticket)).toEqual(['COD-4']);
    expect([...kept.piled]).toEqual(['COD-1']);
    expect(kept.later).toEqual([
      {
        ticket: 'COD-2',
        title: 'Title COD-2',
        until: null,
        label: 'until it changes'
      },
      {
        ticket: 'COD-3',
        title: 'Title COD-3',
        until: '2027-01-05',
        label: expect.stringMatching(/^until /)
      }
    ]);
  });

  it('says why a ticket is not among the cards', () => {
    const rows = [row('COD-1'), row('COD-2'), row('COD-3')];
    const deck = order(rows, {
      pile: [{ ticket: 'COD-1' }],
      later: [
        {
          ticket: 'COD-2',
          until: null,
          seen_updated_at: '2026-12-20T00:00:00Z',
          at: '2026-12-21T00:00:00Z',
          actor: 'desk'
        }
      ]
    });
    expect(whyMissing(deck, 'COD-1')).toBe('on the pile');
    expect(whyMissing(deck, 'COD-2')).toBe('put off until it changes');
    expect(whyMissing(deck, 'COD-9')).toBe('not waiting for a label');
  });

  it('brings a ticket back when its day passed or it changed', () => {
    const rows = [row('COD-2'), row('COD-3')];
    const { cards, later } = order(rows, {
      later: [
        {
          ticket: 'COD-2',
          until: null,
          seen_updated_at: '2026-12-10T00:00:00Z',
          at: '2026-12-11T00:00:00Z',
          actor: 'desk'
        },
        {
          ticket: 'COD-3',
          until: '2026-12-25',
          seen_updated_at: '2026-12-10T00:00:00Z',
          at: '2026-12-11T00:00:00Z',
          actor: 'desk'
        }
      ]
    });
    expect(cards.map((c) => c.ticket)).toEqual(['COD-2', 'COD-3']);
    expect(later).toEqual([]);
  });

  it('makes Dismiss the main move of a noise or transient Sentry card', () => {
    const { cards } = order(
      [
        row('COD-1', { sentry: true }),
        row('COD-2', { sentry: true }),
        row('COD-3', { sentry: true }),
        row('COD-4', { sentry: true }),
        row('COD-5')
      ],
      {
        sentry: [
          { id: 'COD-1', verdict: 'noise' },
          { id: 'COD-2', verdict: 'transient' },
          { id: 'COD-3', verdict: 'bug' },
          { id: 'COD-4', verdict: 'unread' }
        ]
      }
    );
    expect(
      cards.map((c) => [c.ticket, c.verdict, c.primary, c.reason])
    ).toEqual([
      ['COD-1', 'noise', 'dismiss', 'Sentry verdict: noise'],
      ['COD-2', 'transient', 'dismiss', 'Sentry verdict: transient'],
      ['COD-3', 'bug', 'ready', ''],
      ['COD-4', 'unread', 'ready', ''],
      ['COD-5', null, 'ready', '']
    ]);
  });
});

describe('pileNote', () => {
  it('names the reason most items share, ignoring case and edge spaces', () => {
    expect(
      pileNote([
        { reason: 'Done on main' },
        { reason: ' done on main ' },
        { reason: 'Duplicate' },
        { reason: 'Done on main' }
      ])
    ).toEqual({ reason: 'Done on main', count: 3 });
  });

  it('is null when no reason repeats', () => {
    expect(pileNote([{ reason: 'a' }, { reason: 'b' }])).toBeNull();
    expect(pileNote([])).toBeNull();
  });
});
