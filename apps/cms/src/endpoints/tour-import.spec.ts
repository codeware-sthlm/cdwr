/** @jest-environment node */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { fakePayload, fakeReq } from '@codeware/shared/util/testing/payload';
import { ValidationError } from 'payload';

import { getSingleTenantIdFromHeaders } from '../components/admin/utils/tenant-where';
import { mayEditActiveTenant } from '../security/may-edit-active-tenant';
import {
  readPlaceKinds,
  readWorkspaceLocale
} from '../utils/tour-import-locale';

import { tourImportEndpoint } from './tour-import';

jest.mock('payload', () => ({
  addDataAndFileToRequest: jest.fn(),
  headersWithCors: () => ({}),
  ValidationError: class ValidationError extends Error {
    data: { errors: Array<{ path: string; message: string }> };
    constructor(results: { errors: Array<{ path: string; message: string }> }) {
      super('The following field is invalid');
      this.data = { errors: results.errors };
    }
  }
}));
jest.mock('@codeware/app-cms/ui/fields', () => ({
  formatSlugText: (value: string) =>
    value
      .replace(/ /g, '-')
      .replace(/[^\w-/]+/g, '')
      .toLowerCase()
}));
jest.mock('@codeware/app-cms/util/content-templates', () => ({
  convertMarkdownToLexical: jest.fn().mockResolvedValue({ root: {} })
}));
jest.mock('../components/admin/utils/tenant-where', () => ({
  getSingleTenantIdFromHeaders: jest.fn()
}));
jest.mock('../security/may-edit-active-tenant', () => ({
  mayEditActiveTenant: jest.fn()
}));
jest.mock('../utils/tour-import-locale', () => ({
  readPlaceKinds: jest.fn(),
  readWorkspaceLocale: jest.fn()
}));

const fixtureText = readFileSync(
  join(
    __dirname,
    '../../../../libs/shared/util/seed/src/lib/tour-import/germany-2027.fixture.json'
  ),
  'utf8'
);
const fixture = JSON.parse(fixtureText) as {
  places: Array<{ name: string }>;
  tour: {
    included: Array<string>;
    itinerary: Array<{ places?: Array<string> }>;
  };
};

const find = jest.fn();
const create = jest.fn();
const beginTransaction = jest.fn();
const commitTransaction = jest.fn();
const rollbackTransaction = jest.fn();
const logger = { error: jest.fn() };

const call = (text: unknown = fixtureText) => {
  const req = fakeReq({
    user: { id: 1 },
    data: { text },
    headers: new Headers(),
    payload: fakePayload({
      find,
      create,
      logger,
      config: {},
      db: { beginTransaction, commitTransaction, rollbackTransaction }
    })
  });
  return tourImportEndpoint.handler(req);
};

const created = (collection: string) =>
  create.mock.calls.filter(([args]) => args.collection === collection);

/** Places found in the workspace, then tours with the slug */
const workspace = (options: {
  places?: Array<{ id: number; name: string }>;
  tours?: number;
}) =>
  find.mockImplementation(async ({ collection }: { collection: string }) => {
    if (collection === 'places') {
      return { docs: options.places ?? [] };
    }
    return { docs: [], totalDocs: options.tours ?? 0 };
  });

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(mayEditActiveTenant).mockResolvedValue(true);
  jest.mocked(getSingleTenantIdFromHeaders).mockReturnValue(5);
  jest.mocked(readPlaceKinds).mockResolvedValue(
    new Map([
      ['hotel', 11],
      ['activity', 12]
    ])
  );
  jest.mocked(readWorkspaceLocale).mockResolvedValue('sv');
  beginTransaction.mockResolvedValue('tx');
  workspace({});
  let nextId = 100;
  create.mockImplementation(async ({ collection, data }) => ({
    id: nextId++,
    title: data.title,
    collection
  }));
});

describe('tourImportEndpoint', () => {
  it('creates the places and a draft tour in one transaction', async () => {
    const response = await call();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(created('places')).toHaveLength(fixture.places.length);
    expect(created('tours')).toHaveLength(1);

    const [{ data, draft, locale, overrideAccess }] = created('tours')[0];
    expect(draft).toBe(true);
    expect(locale).toBe('sv');
    expect(overrideAccess).toBe(false);
    expect(data).toMatchObject({
      _status: 'draft',
      tenant: 5,
      included: fixture.tour.included.map((item) => ({ item }))
    });
    expect(data).not.toHaveProperty('heroImage');
    expect(data.itinerary).toHaveLength(fixture.tour.itinerary.length);

    // Days point at the ids the places were given, in the order named
    const idByName = new Map(
      created('places').map(([args], index) => [args.data.name, 100 + index])
    );
    fixture.tour.itinerary.forEach((day, index) => {
      expect(data.itinerary[index].places).toEqual(
        (day.places ?? []).map((name) => idByName.get(name))
      );
    });

    expect(commitTransaction).toHaveBeenCalledWith('tx');
    expect(rollbackTransaction).not.toHaveBeenCalled();
    expect(body).toMatchObject({
      placesCreated: fixture.places.length,
      placesReused: 0
    });
    expect(typeof body.heroImageNote).toBe('string');
  });

  it('reuses a place that exists, without creating it', async () => {
    const [first] = fixture.places;
    workspace({ places: [{ id: 7, name: first.name }] });

    const response = await call();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(created('places')).toHaveLength(fixture.places.length - 1);
    expect(
      created('places').some(([args]) => args.data.name === first.name)
    ).toBe(false);
    expect(body).toMatchObject({ placesReused: 1 });
    const [{ data }] = created('tours')[0];
    const day = fixture.tour.itinerary.findIndex((item) =>
      item.places?.includes(first.name)
    );
    const idByName = new Map(
      created('places').map(([args], index) => [args.data.name, 100 + index])
    );
    idByName.set(first.name, 7);
    expect(data.itinerary[day].places).toEqual(
      (fixture.tour.itinerary[day].places ?? []).map((name) =>
        idByName.get(name)
      )
    );
  });

  it('refuses a slug the workspace already has', async () => {
    workspace({ tours: 1 });

    const response = await call();
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.problems).toEqual([
      expect.stringMatching(
        /^tour\.slug: a tour with the slug ".+" already exists/
      )
    ]);
    expect(create).not.toHaveBeenCalled();
    expect(beginTransaction).not.toHaveBeenCalled();
  });

  it('refuses a title that makes no slug, when none is given', async () => {
    workspace({});
    const { slug: _slug, ...tour } = fixture.tour as Record<string, unknown>;

    const response = await call(
      JSON.stringify({ ...fixture, tour: { ...tour, title: '---' } })
    );
    const { problems } = await response.json();

    expect(response.status).toBe(400);
    expect(problems).toEqual([
      expect.stringMatching(
        /^tour\.slug: no slug could be made from the title "---"/
      )
    ]);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses an unknown kind', async () => {
    jest.mocked(readPlaceKinds).mockResolvedValue(new Map([['hotel', 11]]));

    const response = await call();
    const { problems } = await response.json();

    expect(response.status).toBe(400);
    expect(problems[0]).toMatch(
      /^places\[\d+\]\.kind: unknown kind "activity"; use one of "hotel"$/
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses an itinerary place that is nowhere', async () => {
    const data = JSON.parse(fixtureText);
    data.tour.itinerary[1].places = ['Nowhere Inn'];

    const response = await call(JSON.stringify(data));
    const { problems } = await response.json();

    expect(response.status).toBe(400);
    expect(problems).toEqual([
      'tour.itinerary[1].places[0]: no place named "Nowhere Inn" in places or in the workspace'
    ]);
    expect(create).not.toHaveBeenCalled();
  });

  it('reports every problem at once', async () => {
    workspace({ tours: 1 });
    jest.mocked(readPlaceKinds).mockResolvedValue(new Map());
    const data = JSON.parse(fixtureText);
    data.tour.itinerary[0].places = ['Nowhere Inn'];

    const response = await call(JSON.stringify(data));
    const { problems } = await response.json();

    expect(response.status).toBe(400);
    expect(problems.length).toBeGreaterThan(3);
    expect(problems.some((line: string) => line.includes('.kind:'))).toBe(true);
    expect(problems.some((line: string) => line.includes('Nowhere Inn'))).toBe(
      true
    );
    expect(problems.some((line: string) => line.startsWith('tour.slug:'))).toBe(
      true
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('is forbidden to someone who may not edit the workspace', async () => {
    jest.mocked(mayEditActiveTenant).mockResolvedValue(false);

    const response = await call();

    expect(response.status).toBe(403);
    expect(create).not.toHaveBeenCalled();
  });

  it('needs a selected workspace', async () => {
    jest.mocked(getSingleTenantIdFromHeaders).mockReturnValue(null);

    const response = await call();
    const { problems } = await response.json();

    expect(response.status).toBe(400);
    expect(problems).toEqual([
      '(root): select a workspace before importing a tour'
    ]);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a body without text', async () => {
    const response = await call(42);

    expect(response.status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it('answers invalid JSON with problems', async () => {
    const response = await call('{ not json');
    const { problems } = await response.json();

    expect(response.status).toBe(400);
    expect(problems[0]).toMatch(/^\(root\): not valid JSON/);
    expect(create).not.toHaveBeenCalled();
  });

  it('rolls back when the tour cannot be created', async () => {
    create.mockImplementation(async ({ collection }) => {
      if (collection === 'tours') {
        throw new Error('db');
      }
      return { id: 1 };
    });

    const response = await call();

    expect(response.status).toBe(500);
    expect(rollbackTransaction).toHaveBeenCalledWith('tx');
    expect(commitTransaction).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[tourImport]')
    );
  });

  it('turns a validation error into problems, after rolling back', async () => {
    create.mockImplementation(async ({ collection }) => {
      if (collection === 'tours') {
        throw new ValidationError({
          errors: [{ path: 'price', message: 'too low' }]
        });
      }
      return { id: 1 };
    });

    const response = await call();
    const { problems } = await response.json();

    expect(response.status).toBe(400);
    expect(problems).toEqual(['tour.price: too low']);
    expect(rollbackTransaction).toHaveBeenCalledWith('tx');
  });

  it('reports a place that fails validation by its index, after rolling back', async () => {
    create.mockImplementation(async ({ collection, data }) => {
      if (collection === 'places' && data.name === fixture.places[2].name) {
        throw new ValidationError({
          errors: [{ path: 'url', message: 'invalid' }]
        });
      }
      return { id: 1 };
    });

    const response = await call();
    const { problems } = await response.json();

    expect(response.status).toBe(400);
    expect(problems).toEqual(['places[2].url: invalid']);
    expect(rollbackTransaction).toHaveBeenCalledWith('tx');
    expect(created('tours')).toHaveLength(0);
  });

  it('creates a tour without intent as interest', async () => {
    const data = JSON.parse(fixtureText);
    delete data.tour.intent;
    delete data.tour.departureDate;
    delete data.tour.bookingDeadline;

    const response = await call(JSON.stringify(data));

    expect(response.status).toBe(200);
    expect(created('tours')[0][0].data.intent).toBe('interest');
  });
});
