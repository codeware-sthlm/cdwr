import { type ShowFilter, toShowFilter } from './show-filter';

type Params = Parameters<typeof toShowFilter>[0];

const cases: Array<[Params, ShowFilter]> = [
  [undefined, 'all'],
  [{}, 'all'],
  [{ show: 'unread' }, 'unread'],
  [{ show: 'failed' }, 'failed'],
  [{ show: 'all' }, 'all'],
  [{ show: 'bogus' }, 'all'],
  [{ show: ['failed', 'unread'] }, 'all'],
  [{ unread: 'true' }, 'unread'],
  [{ unread: 'false' }, 'all'],
  [{ show: 'failed', unread: 'true' }, 'failed'],
  [{ show: 'bogus', unread: 'true' }, 'unread']
];

describe('toShowFilter', () => {
  it.each(cases)('reads %j as %s', (searchParams, expected) => {
    expect(toShowFilter(searchParams)).toBe(expected);
  });
});
