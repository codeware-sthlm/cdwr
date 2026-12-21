import { describe, expect, it } from 'vitest';

import {
  parseClientMessage,
  parsePresenceMessage,
  parseServerMessage
} from './protocol';

const state = { focus: 'title', idle: false };

describe('parsePresenceMessage', () => {
  it.each([
    { type: 'hello', tab: 't1', state },
    { type: 'state', tab: 't1', state },
    { type: 'pointer', tab: 't1', pointer: null },
    { type: 'leave', tab: 't1' }
  ])('accepts $type', (message) => {
    expect(parsePresenceMessage(message)).toEqual(message);
  });

  it('refuses an edit-family message', () => {
    expect(
      parsePresenceMessage({
        type: 'sync-request',
        tab: 't1',
        locale: null,
        request: 'r1'
      })
    ).toBe(null);
  });
});

describe('parseClientMessage', () => {
  it('accepts every message type', () => {
    expect(parseClientMessage({ type: 'hello', tab: 't-1', state })).toEqual({
      type: 'hello',
      tab: 't-1',
      state
    });
    expect(parseClientMessage({ type: 'state', tab: 't_1', state })).not.toBe(
      null
    );
    expect(
      parseClientMessage({
        type: 'pointer',
        tab: 't1',
        pointer: { path: 'title', x: 0, y: 1 }
      })
    ).not.toBe(null);
    expect(
      parseClientMessage({ type: 'pointer', tab: 't1', pointer: null })
    ).not.toBe(null);
    expect(parseClientMessage({ type: 'leave', tab: 't1' })).not.toBe(null);
  });

  it('accepts a null focus', () => {
    expect(
      parseClientMessage({
        type: 'state',
        tab: 't1',
        state: { focus: null, idle: true }
      })
    ).not.toBe(null);
  });

  it('refuses an out-of-range pointer', () => {
    for (const [x, y] of [
      [1.1, 0],
      [0, -0.1]
    ]) {
      expect(
        parseClientMessage({
          type: 'pointer',
          tab: 't1',
          pointer: { path: 'title', x, y }
        })
      ).toBe(null);
    }
  });

  it('refuses a field path that is empty or too long', () => {
    expect(
      parseClientMessage({
        type: 'state',
        tab: 't1',
        state: { focus: 'a'.repeat(257), idle: false }
      })
    ).toBe(null);
    expect(
      parseClientMessage({
        type: 'state',
        tab: 't1',
        state: { focus: '', idle: false }
      })
    ).toBe(null);
  });

  it('refuses a bad tab id', () => {
    expect(parseClientMessage({ type: 'leave', tab: 'a b' })).toBe(null);
    expect(parseClientMessage({ type: 'leave', tab: '' })).toBe(null);
  });

  it('refuses an unknown type and non-objects', () => {
    expect(parseClientMessage({ type: 'nope', tab: 't1' })).toBe(null);
    expect(parseClientMessage(null)).toBe(null);
    expect(parseClientMessage('hello')).toBe(null);
  });

  it('strips a forged sender', () => {
    const parsed = parseClientMessage({
      type: 'hello',
      tab: 't1',
      state,
      from: { id: '1', name: 'Admin', color: '#000' },
      at: 5
    });
    expect(parsed).toEqual({ type: 'hello', tab: 't1', state });
    expect(parsed).not.toHaveProperty('from');
  });
});

describe('parseServerMessage', () => {
  const from = { id: '1', name: 'Ada', color: '#e11d48' };

  it('accepts a message with a sender and a time', () => {
    expect(
      parseServerMessage({ type: 'leave', tab: 't1', from, at: 10 })
    ).toEqual({ type: 'leave', tab: 't1', from, at: 10 });
  });

  it('refuses a message without a sender', () => {
    expect(parseServerMessage({ type: 'leave', tab: 't1', at: 10 })).toBe(null);
  });
});
