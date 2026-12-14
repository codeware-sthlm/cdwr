import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { formatIssuePath, parseTourImport } from './tour-import.schema';

const fixtureText = readFileSync(
  join(import.meta.dirname, 'germany-2027.fixture.json'),
  'utf8'
);
const fixture = JSON.parse(fixtureText) as {
  places: Array<unknown>;
  tour: Record<string, unknown>;
};

const problemsOf = (value: unknown): Array<string> => {
  const result = parseTourImport(JSON.stringify(value));
  return result.ok ? [] : result.problems;
};

const without = (object: Record<string, unknown>, key: string) =>
  Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));

const withTour = (patch: Record<string, unknown>) => ({
  ...fixture,
  tour: { ...fixture.tour, ...patch }
});

describe('parseTourImport', () => {
  it('accepts the Germany fixture verbatim', () => {
    const result = parseTourImport(fixtureText);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.tour.itinerary).toHaveLength(6);
      expect(result.data.places).toHaveLength(15);
    }
  });

  it('accepts it inside a json code fence, with whitespace around', () => {
    const fenced = `\n  \`\`\`json\n${fixtureText}\n\`\`\`  \n`;

    expect(parseTourImport(fenced).ok).toBe(true);
    expect(parseTourImport(`\`\`\`\n${fixtureText}\n\`\`\``).ok).toBe(true);
  });

  it('accepts the smallest tour', () => {
    const minimal = {
      tour: {
        title: 'T',
        summary: 'S',
        destination: 'D',
        price: 0,
        currency: 'SEK'
      }
    };

    expect(problemsOf(minimal)).toEqual([]);
  });

  it('reports a misspelled key with its path and the allowed keys', () => {
    const rest = without(fixture.tour, 'departureDate');
    const problems = problemsOf({
      ...fixture,
      tour: { ...rest, departure_date: '2027-05-23' }
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^tour: unknown key "departure_date"/);
    expect(problems[0]).toContain('allowed keys: title, slug');
  });

  it('reports an unknown key inside an itinerary day', () => {
    const itinerary = [{ title: 'A', place: ['x'] }];

    expect(problemsOf(withTour({ itinerary }))[0]).toMatch(
      /^tour\.itinerary\[0\]: unknown key "place"/
    );
  });

  it('reports a date that is not YYYY-MM-DD', () => {
    expect(problemsOf(withTour({ departureDate: '23 maj' }))).toEqual([
      'tour.departureDate: expected a date as YYYY-MM-DD, got "23 maj"'
    ]);
  });

  it('reports a date that does not exist', () => {
    expect(problemsOf(withTour({ departureDate: '2027-02-30' }))[0]).toContain(
      'tour.departureDate: expected a date as YYYY-MM-DD'
    );
  });

  it('reports a price written as a string', () => {
    expect(problemsOf(withTour({ price: '19900' }))).toEqual([
      'tour.price: expected a number, got "19900"'
    ]);
  });

  it('reports a missing currency', () => {
    expect(
      problemsOf({ ...fixture, tour: without(fixture.tour, 'currency') })
    ).toEqual(['tour.currency: is required']);
  });

  it('reports an object where a text is expected', () => {
    expect(problemsOf(withTour({ title: { a: 1 } }))).toEqual([
      'tour.title: expected a string, got an object'
    ]);
  });

  it('reports a negative price', () => {
    expect(problemsOf(withTour({ price: -1 }))[0]).toContain(
      'tour.price: must be 0 or more'
    );
  });

  it('reports a currency or intent outside the list', () => {
    const problems = problemsOf(withTour({ currency: 'kr', intent: 'book' }));

    expect(problems).toContain(
      'tour.currency: expected one of "EUR", "SEK", "USD", "GBP", got "kr"'
    );
    expect(problems).toContain(
      'tour.intent: expected one of "booking", "interest", got "book"'
    );
  });

  it('reports a missing required field', () => {
    const rest = without(fixture.tour, 'title');

    expect(problemsOf({ ...fixture, tour: rest })).toEqual([
      'tour.title: is required'
    ]);
  });

  it('reports a slug that is not lowercase-dashed', () => {
    expect(problemsOf(withTour({ slug: 'Vinresa Tyskland' }))[0]).toMatch(
      /^tour\.slug: expected a lowercase slug with dashes/
    );
  });

  it('reports a meta title or description longer than the instruction allows', () => {
    expect(
      problemsOf(
        withTour({
          meta: { title: 'x'.repeat(61), description: 'y'.repeat(161) }
        })
      )
    ).toEqual([
      'tour.meta.title: must be at most 60 characters, got 61',
      'tour.meta.description: must be at most 160 characters, got 161'
    ]);
  });

  it('reports a booking without a departure date', () => {
    const rest = without(fixture.tour, 'departureDate');

    expect(
      problemsOf({ ...fixture, tour: { ...rest, intent: 'booking' } })
    ).toEqual([
      expect.stringMatching(
        /^tour\.intent: a tour that is "booking" needs a departureDate/
      )
    ]);
  });

  it('accepts a booking that has a departure date', () => {
    expect(problemsOf(withTour({ intent: 'booking' }))).toEqual([]);
  });

  it('reports a booking deadline after the departure', () => {
    expect(problemsOf(withTour({ bookingDeadline: '2027-06-01' }))[0]).toMatch(
      /^tour\.bookingDeadline: must be on or before the departureDate 2027-05-23/
    );
    expect(problemsOf(withTour({ bookingDeadline: '2027-05-01' }))).toEqual([]);
  });

  it('reports a duplicate place name at the second one', () => {
    const places = [...fixture.places, fixture.places[0]];

    expect(problemsOf({ ...fixture, places })).toEqual([
      'places[15].name: duplicate place name "Hotel Zum Ritter, Fulda", already listed as places[0]'
    ]);
  });

  it('does not require itinerary places to be listed in places', () => {
    const itinerary = [
      { title: 'A', places: ['A place already in the workspace'] }
    ];

    expect(problemsOf(withTour({ itinerary }))).toEqual([]);
  });

  it('reports invalid JSON as one problem', () => {
    const result = parseTourImport('{"tour": {"title": }');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems).toHaveLength(1);
      expect(result.problems[0]).toMatch(/^\(root\): not valid JSON: /);
    }
  });

  it('reports a JSON value that is not an object', () => {
    expect(problemsOf([1, 2])[0]).toBe(
      '(root): expected an object, got a list'
    );
  });

  it('reports empty input', () => {
    expect(parseTourImport('  \n')).toEqual({
      ok: false,
      problems: ['(root): nothing was pasted']
    });
  });

  it('reports several problems at once', () => {
    const problems = problemsOf(
      withTour({
        price: 'free',
        departureDate: '23 maj',
        slug: 'No Good',
        itinerary: [
          { title: 'A' },
          { description: 'no title', places: ['x', 3] }
        ]
      })
    );

    expect(problems).toEqual(
      expect.arrayContaining([
        'tour.price: expected a number, got "free"',
        'tour.departureDate: expected a date as YYYY-MM-DD, got "23 maj"',
        'tour.itinerary[1].title: is required',
        'tour.itinerary[1].places[1]: expected a string, got 3'
      ])
    );
    expect(problems.length).toBeGreaterThanOrEqual(5);
  });
});

describe('formatIssuePath', () => {
  it('writes keys with dots and indexes in brackets', () => {
    expect(formatIssuePath(['tour', 'itinerary', 1, 'places', 2])).toBe(
      'tour.itinerary[1].places[2]'
    );
  });

  it('names the document itself (root)', () => {
    expect(formatIssuePath([])).toBe('(root)');
  });

  it('starts with an index when the path does', () => {
    expect(formatIssuePath([0, 'name'])).toBe('[0].name');
  });
});
