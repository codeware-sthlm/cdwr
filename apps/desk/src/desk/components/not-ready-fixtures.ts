import { vi } from 'vitest';

import type { NotReadyCard, NotReadyOrder } from '../view/deck';

import type { NotReadyTabProps } from './not-ready-tab';

/** A deck card with the fields a spec rarely cares about filled in */
export const notReadyCard = (
  ticket: string,
  over: Partial<NotReadyCard> = {}
): NotReadyCard => ({
  ticket,
  title: `Title ${ticket}`,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-20T00:00:00Z',
  changedAt: null,
  parent: null,
  blockers: [],
  asks: null,
  details: null,
  pr: null,
  bucket: 7,
  whyFirst: 'Oldest',
  reviewLine: null,
  sentry: false,
  verdict: null,
  primary: 'ready',
  reason: '',
  ...over
});

/** The Not ready tab's props with the cards and put-off tickets given; none by default */
export const notReadyProps = (
  cards: NotReadyCard[] = [],
  later: NotReadyOrder['later'] = []
): NotReadyTabProps => ({
  deck: { cards, later, piled: new Set() },
  deckLoaded: true,
  can: true,
  readyStates: new Map(),
  sending: new Set(),
  notes: new Map(),
  actions: {
    ready: vi.fn(() => Promise.resolve(true)),
    later: vi.fn(() => Promise.resolve(true)),
    clearLater: vi.fn(() => Promise.resolve(true)),
    pile: vi.fn(() => Promise.resolve(true)),
    ask: vi.fn()
  },
  threads: []
});
