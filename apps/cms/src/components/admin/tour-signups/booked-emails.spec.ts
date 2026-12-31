import { bookedEmails, bookedWithoutEmail } from './booked-emails';
import type { TourSignupItem } from './types';

const signup = (
  id: number,
  overrides: Partial<TourSignupItem> = {}
): TourSignupItem => ({
  id,
  name: `Guest ${id}`,
  email: `guest${id}@example.com`,
  phone: null,
  people: 1,
  status: 'booked',
  queuePosition: null,
  notes: null,
  signedUpAt: '2026-01-01T10:00:00.000Z',
  statusChangedAt: null,
  termsAcceptedAt: null,
  anonymized: false,
  ...overrides
});

describe('bookedEmails', () => {
  it.each<{
    name: string;
    signups: Array<TourSignupItem>;
    expected: Array<string>;
  }>([
    {
      name: 'leaves out anonymized rows',
      signups: [signup(1, { anonymized: true }), signup(2)],
      expected: ['guest2@example.com']
    },
    {
      name: 'skips blank addresses',
      signups: [
        signup(1, { email: '' }),
        signup(2, { email: '  ' }),
        signup(3)
      ],
      expected: ['guest3@example.com']
    },
    {
      name: 'keeps the first of a duplicate in another case',
      signups: [
        signup(1, { email: 'Anna@Example.com' }),
        signup(2, { email: 'anna@example.com' })
      ],
      expected: ['Anna@Example.com']
    },
    {
      name: 'keeps the order of the list',
      signups: [signup(3), signup(1), signup(2)],
      expected: [
        'guest3@example.com',
        'guest1@example.com',
        'guest2@example.com'
      ]
    },
    { name: 'is empty without signups', signups: [], expected: [] }
  ])('$name', ({ signups, expected }) => {
    expect(bookedEmails(signups)).toEqual(expected);
  });
});

describe('bookedWithoutEmail', () => {
  it.each<{ name: string; signups: Array<TourSignupItem>; expected: number }>([
    {
      name: 'counts anonymized and blank rows',
      signups: [
        signup(1, { anonymized: true }),
        signup(2, { email: ' ' }),
        signup(3)
      ],
      expected: 2
    },
    {
      name: 'does not count a duplicate address',
      signups: [
        signup(1, { email: 'anna@example.com' }),
        signup(2, { email: 'anna@example.com' })
      ],
      expected: 0
    },
    { name: 'is zero without signups', signups: [], expected: 0 }
  ])('$name', ({ signups, expected }) => {
    expect(bookedWithoutEmail(signups)).toEqual(expected);
  });
});
