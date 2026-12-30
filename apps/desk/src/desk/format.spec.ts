import { describe, expect, it } from 'vitest';

import {
  ageText,
  bytes,
  dayKey,
  mtok,
  niceCeil,
  plural,
  runTime,
  seenAgo,
  span,
  stockholmWhen,
  tidy,
  usd
} from './format';

describe('tidy', () => {
  it.each([
    ['[the plan](https://example.com/x)', 'the plan'],
    [
      '[https://linear.app/codeware/issue/cod-12/x](https://linear.app/codeware/issue/cod-12/x)',
      'COD-12'
    ],
    ['<https://github.com/codeware-sthlm/cdwr/pull/699>', '#699'],
    ['see https://www.example.com/a/b/. Done', 'see example.com/a/b. Done'],
    ['https://linear.app/codeware/issue/COD-5/title,', 'COD-5,']
  ])('%s -> %s', (input, expected) => {
    expect(tidy(input)).toBe(expected);
  });
});

describe('plural', () => {
  it('picks one only for exactly one', () => {
    expect(plural(1, 'slot', 'slots')).toBe('1 slot');
    expect(plural(0, 'slot', 'slots')).toBe('0 slots');
    expect(plural(2, 'slot', 'slots')).toBe('2 slots');
  });
});

describe('ageText and span', () => {
  it.each([
    [0, '0 min ago'],
    [-3, '0 min ago'],
    [59.4, '59 min ago'],
    [60, '1 h ago'],
    [47 * 60, '47 h ago'],
    [48 * 60, '2 days ago']
  ])('ageText(%s) -> %s', (min, text) => {
    expect(ageText(min)).toBe(text);
  });

  it.each([
    [5, '5 min'],
    [65, '1 h 5 min']
  ])('span(%s) -> %s', (min, text) => {
    expect(span(min)).toBe(text);
  });
});

describe('time helpers', () => {
  const now = new Date('2026-10-29T12:00:00');

  it('measures how long ago an ISO time was', () => {
    expect(seenAgo('2026-10-29T11:30:00', now)).toBe('30 min ago');
    expect(seenAgo(null, now)).toBe('');
  });

  it('parses a stamp as local time', () => {
    expect(runTime('2026-10-29 12:00')).toBe(now.getTime());
  });

  it('reads a time on Stockholm days, whatever the browser zone', () => {
    const now = new Date('2026-12-30T12:00:00Z');
    // 23:30 in Stockholm on the same day: the time alone
    expect(stockholmWhen(new Date('2026-12-30T22:30:00Z'), now)).toMatch(/^\d/);
    // 00:30 in Stockholm on the next day, still the 30th in UTC: the weekday first
    expect(stockholmWhen(new Date('2026-12-30T23:30:00Z'), now)).toMatch(
      /^[A-Za-z]{3}\S* \d/
    );
    // 09:00 in Stockholm
    expect(stockholmWhen(new Date('2026-12-30T08:00:00Z'), now)).toMatch(
      /^0?9\D00/
    );
  });

  it('keys a day in local time', () => {
    expect(dayKey(now)).toBe('2026-10-29');
    expect(dayKey(now.getTime())).toBe('2026-10-29');
    expect(dayKey('2026-01-05T00:30:00')).toBe('2026-01-05');
  });
});

describe('numbers', () => {
  it('formats dollars', () => {
    expect(usd(1234.5)).toBe('$1,235');
    expect(usd(1.5, 2)).toBe('$1.50');
    expect(usd(null)).toBe('?');
    expect(usd(undefined)).toBe('?');
  });

  it.each([
    [0, 1],
    [10, 10],
    [11, 20],
    [21, 25],
    [26, 50],
    [51, 100]
  ])('niceCeil(%s) -> %s', (v, expected) => {
    expect(niceCeil(v)).toBe(expected);
  });

  it.each([
    [999, '999'],
    [1500, '2k'],
    [2_400_000, '2.4M'],
    [3_456_000_000, '3.46B']
  ])('mtok(%s) -> %s', (n, text) => {
    expect(mtok(n)).toBe(text);
  });

  it.each([
    [0, '0 MiB'],
    [512 * 2 ** 20, '512 MiB'],
    [2 ** 30, '1.0 GiB'],
    [7.5 * 2 ** 30, '7.5 GiB']
  ])('bytes(%s) -> %s', (n, text) => {
    expect(bytes(n)).toBe(text);
  });
});
