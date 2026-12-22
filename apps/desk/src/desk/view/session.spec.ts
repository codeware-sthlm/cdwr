import { describe, expect, it } from 'vitest';

import { model } from '../model';
import type { SessionState } from '../types';

import { NOW, filled, runs, view } from './fixtures';
import { headline } from './session';

const withPr = (pr: number | null) => ({
  steps: 0,
  done: 0,
  next: null,
  idea: null,
  sentry: null,
  blockedBy: [],
  pr,
  prAt: null
});

describe('headline', () => {
  it('counts the wait rows and names the first in the idle headline, hand-offs included', () => {
    const state = filled();
    state.data.runs = runs(
      view({
        next: [],
        table: {
          before: [],
          label: [],
          after: [{ ticket: 'COD-5', kind: 'handoffs', items: ['a'] }]
        }
      })
    );
    state.data.ideas = [];
    const h = headline(model(state, NOW), state.details, NOW);
    expect(h.text).toEqual([
      'Nothing for the agent. 1 thing waits on you',
      ', starting with ',
      { id: 'COD-5' },
      '.'
    ]);
    expect(h.tone).toBe('wait');
  });

  it('names the queued item and what holds it in the idle headline', () => {
    const state = filled();
    state.data.ideas = [];
    state.data.runs = runs(
      view({
        next: [
          {
            ticket: 'COD-20',
            reason: 'ready',
            waitsFor: { kind: 'blocker', tickets: ['COD-60', 'COD-59'] }
          }
        ],
        table: {
          before: [],
          label: [],
          after: [{ ticket: 'COD-5', kind: 'handoffs', items: ['a'] }]
        }
      })
    );
    const { text } = headline(model(state, NOW), state.details, NOW);
    expect(text).toEqual([
      'Nothing for the agent until ',
      { id: 'COD-60' },
      ' and ',
      { id: 'COD-59' },
      ' are done: ',
      { id: 'COD-20' },
      ' is next.',
      ' 1 thing waits on you',
      ', starting with ',
      { id: 'COD-5' },
      '.'
    ]);
  });

  it('ends the idle headline at the queued item when nothing waits on you', () => {
    const state = filled();
    state.data.ideas = [];
    state.data.runs = runs(
      view({
        next: [
          {
            ticket: 'COD-20',
            reason: 'ready',
            waitsFor: { kind: 'blocker', tickets: ['COD-60'] }
          }
        ],
        table: { before: [], label: [], after: [] }
      })
    );
    const { text } = headline(model(state, NOW), state.details, NOW);
    expect(text).toEqual([
      'Nothing for the agent until ',
      { id: 'COD-60' },
      ' is done: ',
      { id: 'COD-20' },
      ' is next.'
    ]);
  });

  it('names the first ticket the scheduler can start, not a blocked one', () => {
    const state = filled();
    state.data.runs = runs(
      view({
        next: [
          {
            ticket: 'COD-1',
            reason: 'ready',
            waitsFor: { kind: 'blocker', tickets: ['COD-9'] }
          },
          { ticket: 'COD-2', reason: 'answered' }
        ]
      })
    );
    const { text } = headline(model(state, NOW), state.details, NOW);
    expect(text).toContainEqual({ id: 'COD-2' });
    expect(text).not.toContainEqual({ id: 'COD-1' });
  });

  it('puts the PR in the takes-next headline', () => {
    const session: SessionState = {
      state: 'alive',
      detail: 'working',
      ticket: 'COD-1',
      lastSeen: '2026-10-29T11:59:30'
    };
    const state = filled(session);
    state.data.runs = runs(
      view({
        session,
        next: [
          { ticket: 'COD-1', reason: 'ready' },
          { ticket: 'COD-2', reason: 'answered' }
        ]
      })
    );
    state.details.set('COD-1', withPr(31));
    state.details.set('COD-2', withPr(32));
    const { text } = headline(
      model(filled({ state: 'alive', detail: 'working' }), NOW),
      state.details,
      NOW
    );
    expect(text).toContainEqual(expect.objectContaining({ prn: 31 }));
  });

  const alive: SessionState = {
    state: 'alive',
    detail: 'working',
    ticket: 'COD-1',
    lastSeen: '2026-10-29T11:59:30'
  };

  it('says the scheduler plans a ready ticket beside a live session', () => {
    const state = filled(alive);
    state.data.runs = runs(
      view({ session: alive, next: [{ ticket: 'COD-2', reason: 'ready' }] })
    );
    const { text } = headline(model(state, NOW), state.details, NOW);
    expect(text).toContain(' The scheduler plans ');
    expect(text).toContainEqual({ id: 'COD-2' });
    expect(text).not.toContain(' It takes ');
  });

  it('adds no scheduler line when the session holds the only ready ticket', () => {
    const state = filled(alive);
    state.data.runs = runs(
      view({ session: alive, next: [{ ticket: 'COD-1', reason: 'ready' }] })
    );
    const { text } = headline(model(state, NOW), state.details, NOW);
    expect(text).not.toContain(' The scheduler plans ');
  });

  it('says so beside a session waiting on a prompt too', () => {
    const waiting: SessionState = {
      ...alive,
      state: 'waiting',
      detail: 'permission_prompt'
    };
    const state = filled(waiting);
    state.data.runs = runs(
      view({ session: waiting, next: [{ ticket: 'COD-2', reason: 'ready' }] })
    );
    const { text } = headline(model(state, NOW), state.details, NOW);
    expect(text).toContain(' waits on a prompt in your terminal.');
    expect(text).toContain(' The scheduler plans ');
    expect(text).toContainEqual({ id: 'COD-2' });
  });

  it('keeps the no-session text', () => {
    const state = filled();
    state.data.runs = runs(
      view({ next: [{ ticket: 'COD-2', reason: 'ready' }] })
    );
    const { text } = headline(model(state, NOW), state.details, NOW);
    expect(text[0]).toBe('No session is running. The scheduler plans ');
  });
});
