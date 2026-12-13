import {
  buildThemeTokens,
  contrastFailures,
  unreadableTokens
} from '@codeware/shared/util/color';
import {
  type SiteDefinition,
  SiteDefinitionSchema,
  platform
} from '@codeware/shared/util/seed';

import { referencedFiles } from './referenced-files';
import { bookingDeadlineFor, departsIn, tours as toursAt } from './tours';

const DAY_MS = 24 * 60 * 60 * 1000;
const dayNumber = (isoDate: string) => Date.parse(`${isoDate}T00:00:00Z`);

/** The privacy page as JSON, the markdown escaped as the definition holds it */
const privacyPage = (definition?: Pick<SiteDefinition, 'pages'>) =>
  JSON.stringify(definition?.pages.find(({ slug }) => slug === 'privacy'));

describe('departsIn', () => {
  // A Wednesday, so the helper has to move forward to reach a Monday
  const from = new Date('2026-12-09T15:30:00Z');

  it('returns an ISO date that is a Monday', () => {
    for (const weeks of [0, 1, 6, 13, 30]) {
      const date = departsIn(weeks, from);

      expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(`${date}T00:00:00Z`).getUTCDay()).toBe(1);
    }
  });

  it('is on or after the given number of weeks, and less than a week later', () => {
    const start = Date.UTC(2026, 11, 9);

    for (const weeks of [0, 6, 30]) {
      const offset = dayNumber(departsIn(weeks, from)) - start;

      expect(offset).toBeGreaterThanOrEqual(weeks * 7 * DAY_MS);
      expect(offset).toBeLessThan((weeks * 7 + 7) * DAY_MS);
    }
  });

  it('keeps a Monday that is already on the mark', () => {
    // 2026-12-14 is a Monday
    expect(departsIn(1, new Date('2026-12-07T00:00:00Z'))).toBe('2026-12-14');
  });

  it('is deterministic for a fixed date, and ignores the time of day', () => {
    expect(departsIn(8, from)).toBe(departsIn(8, from));
    expect(departsIn(8, new Date('2026-12-09T00:00:00Z'))).toBe(
      departsIn(8, new Date('2026-12-09T23:59:59Z'))
    );
    expect(departsIn(8, from)).toBe('2027-02-08');
  });
});

describe('bookingDeadlineFor', () => {
  it('is fourteen days before the departure', () => {
    expect(bookingDeadlineFor('2027-02-08')).toBe('2027-01-25');
  });
});

describe('the tours showcase definition', () => {
  const tours = toursAt();
  const result = SiteDefinitionSchema.safeParse(tours);
  const text = JSON.stringify(tours);

  it('is a valid site definition, every reference resolving', () => {
    if (!result.success) {
      throw new Error(
        result.error.issues
          .map(({ path, message }) => `${path.join('.')}: ${message}`)
          .join('\n')
      );
    }

    expect(result.success).toBe(true);
  });

  it('keeps the name the showcase registry and the nightly apply know it by', () => {
    expect(tours.name).toBe('showcase:tours');
  });

  it('carries no tenant identity', () => {
    expect(text).not.toMatch(/apiKey|lookupApiKey/);
  });

  it('has exactly six tours over four places', () => {
    expect(tours.tours).toHaveLength(6);
    expect(tours.places).toHaveLength(4);

    const visited = new Set(
      (tours.tours ?? []).flatMap(({ itinerary }) =>
        (itinerary ?? []).flatMap(({ places }) =>
          (places ?? []).map(({ lookupName }) => lookupName)
        )
      )
    );

    expect([...visited].sort()).toEqual(
      (tours.places ?? []).map(({ name }) => name).sort()
    );
  });

  it('names a place kind the platform states', () => {
    for (const { kind } of tours.places ?? []) {
      expect(['hotel', 'activity']).toContain(kind);
    }
  });

  it('shows both flows: five bookings and one registration of interest', () => {
    const intents = (tours.tours ?? []).map(({ intent }) => intent);

    expect(intents.filter((intent) => intent === 'booking')).toHaveLength(5);
    expect(intents.filter((intent) => intent === 'interest')).toHaveLength(1);

    const interest = (tours.tours ?? []).find(
      ({ intent }) => intent === 'interest'
    );

    expect(interest?.departureNote).toBeTruthy();
    expect(interest?.departureDate).toBeUndefined();
    expect(interest?.bookingDeadline).toBeUndefined();
  });

  it('prices every tour in SEK, with something included and a day by day plan', () => {
    for (const tour of tours.tours ?? []) {
      expect(tour.currency).toBe('SEK');
      expect(tour.price).toBeGreaterThan(0);
      expect(tour.included?.length).toBeGreaterThan(0);
      expect(tour.notIncluded?.length).toBeGreaterThan(0);
      expect(tour.itinerary?.length).toBeGreaterThan(0);
      expect(tour.content.length).toBeGreaterThan(0);
    }
  });

  it('dates its departures from the day it is built', () => {
    const departures = (now: Date) =>
      (toursAt(now).tours ?? []).map(({ departureDate }) => departureDate);
    const later = new Date('2027-06-02T12:00:00Z');

    expect(departures(later)).toContain(departsIn(6, later));
    expect(departures(later)).not.toEqual(
      departures(new Date('2026-12-09T12:00:00Z'))
    );
  });

  // Built on each read, and the nightly reset recreates the tours
  it('departs between six and thirty weeks ahead, each on a Monday, and closes a fortnight before', () => {
    const today = Date.now();

    for (const tour of (tours.tours ?? []).filter(
      ({ intent }) => intent === 'booking'
    )) {
      const departure = dayNumber(tour.departureDate as string);
      const deadline = dayNumber(tour.bookingDeadline as string);

      expect(new Date(departure).getUTCDay()).toBe(1);
      expect(departure).toBeGreaterThan(today);
      expect(departure - today).toBeGreaterThanOrEqual(6 * 7 * DAY_MS - DAY_MS);
      expect(departure - today).toBeLessThanOrEqual(
        30 * 7 * DAY_MS + 7 * DAY_MS
      );
      expect(deadline).toBeLessThan(departure);
      expect(departure - deadline).toBe(14 * DAY_MS);
      expect(deadline).toBeGreaterThan(today);
    }
  });

  // Production has no stock library, so a hero image must be the site's own
  it("takes tour hero images from its own media, each a platform stock photo with the platform's alt text", () => {
    const own = (tours.media ?? []).map(({ filename }) => filename);

    for (const { heroImage } of tours.tours ?? []) {
      expect(own).toContain(heroImage.lookupFilename);
    }

    for (const { filename, alt, external } of tours.media ?? []) {
      expect(
        platform.stockMedia.find((stock) => stock.filename === filename)?.alt
      ).toBe(alt);
      expect(external).toBe(true);
    }
  });

  it('shows its generated photographs: a home hero, six tour heroes, a four photo About collage and three post heroes', () => {
    const own = (tours.media ?? []).map(({ filename }) => filename);
    const page = (slug: string) =>
      tours.pages.find((item) => item.slug === slug)?.layout ?? [];
    const home = page('home')[0];
    const collage = page('about').find(
      ({ blockType }) => blockType === 'gallery'
    );

    expect(home).toMatchObject({
      blockType: 'hero',
      media: { lookupFilename: 'stock-tours-home-hero-skerry-dusk.jpg' }
    });
    expect(
      new Set(
        (tours.tours ?? []).map(({ heroImage }) => heroImage.lookupFilename)
      ).size
    ).toBe(6);
    expect(collage).toMatchObject({ layout: 'collage' });
    expect(collage && 'items' in collage ? collage.items : []).toHaveLength(4);
    expect(
      (tours.posts ?? []).map(({ heroImage }) => heroImage?.lookupFilename)
    ).toEqual([
      'stock-tours-news-newloop.jpg',
      'stock-tours-news-packing.jpg',
      'stock-tours-news-firstpaddle.jpg'
    ]);
    expect(own).toHaveLength(14);
    expect(
      referencedFiles(tours).filter((name) => !own.includes(name))
    ).toEqual([]);
  });

  it('has the pages a visitor expects, and a tours listing', () => {
    expect(tours.pages.map(({ slug }) => slug)).toEqual([
      'home',
      'tours',
      'news',
      'about',
      'contact',
      'privacy'
    ]);

    const listing = tours.pages
      .find(({ slug }) => slug === 'tours')
      ?.layout.find(({ blockType }) => blockType === 'tours');

    expect(listing).toBeDefined();
  });

  it('features three tours on the home page, below the hero', () => {
    const home = tours.pages.find(({ slug }) => slug === 'home')?.layout ?? [];

    expect(home[0]?.blockType).toBe('hero');
    expect(home).toContainEqual(
      expect.objectContaining({ blockType: 'tours', limit: 3 })
    );
    expect(home.map(({ blockType }) => blockType)).toContain('callout');
  });

  it('sends every message to the showcase sink, from the contact form', () => {
    const [form] = tours.forms ?? [];

    expect(tours.forms).toHaveLength(1);
    expect(form.title).toBe('Contact');
    expect(form.emailTo).toBe('showcase@cdwr.io');

    const contact = tours.pages.find(({ slug }) => slug === 'contact');

    expect(contact?.layout).toContainEqual(
      expect.objectContaining({
        blockType: 'form',
        form: { lookupTitle: 'Contact' }
      })
    );
  });

  it('uses no email address but the showcase sink', () => {
    // Line breaks are escaped in the JSON, so turn them back into spaces
    const addresses =
      text.replaceAll('\\n', ' ').match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];

    expect(new Set(addresses.map((address) => address.toLowerCase()))).toEqual(
      new Set(['showcase@cdwr.io', 'you@example.com'])
    );
  });

  // PTS reserves 070-174 06 05 to 070-174 06 99 for fiction
  it('uses only phone numbers from the range reserved for fiction', () => {
    const numbers = text.match(/0\d{2}-\d{3} \d{2} \d{2}/g) ?? [];

    expect(numbers.length).toBeGreaterThan(0);

    for (const number of numbers) {
      const [, last] = number.match(/^070-174 06 (\d{2})$/) ?? [];

      expect(Number(last)).toBeGreaterThanOrEqual(5);
      expect(Number(last)).toBeLessThanOrEqual(99);
    }
  });

  it('keeps the top navigation to five items, each pointing at a page', () => {
    const slugs = new Set(tours.pages.map(({ slug }) => slug));
    const navigation = tours.navigation ?? [];

    expect(navigation.length).toBeGreaterThan(0);
    expect(navigation.length).toBeLessThanOrEqual(5);

    for (const item of navigation) {
      const links = 'children' in item ? item.children : [item];

      for (const { reference } of links) {
        expect(reference.relationTo).toBe('pages');
        expect(slugs).toContain(reference.lookupSlug);
      }
    }
  });

  it('opens on a landing page it states', () => {
    const slugs = tours.pages.map(({ slug }) => slug);

    expect(slugs).toContain(
      tours.siteSettings?.general?.landingPage?.lookupSlug
    );
  });

  it('carries three news posts and a page that lists them', () => {
    expect(tours.posts).toHaveLength(3);
    expect(
      tours.pages
        .find(({ slug }) => slug === 'news')
        ?.layout.some(({ blockType }) => blockType === 'posts')
    ).toBe(true);
  });

  describe('its theme', () => {
    const [theme] = tours.customThemes ?? [];
    const { light, dark } = buildThemeTokens(
      theme.recipe,
      theme.overrides ?? {}
    );

    it('is the only theme on offer, selected as the default', () => {
      const general = tours.siteSettings?.general;

      expect(tours.customThemes).toHaveLength(1);
      expect(general?.themes ?? []).toEqual([]);
      expect(general?.customThemes).toEqual([{ lookupSlug: theme.slug }]);
      expect(general?.defaultTheme).toBe(theme.slug);
    });

    it('passes the contrast gate in light and dark', () => {
      expect(contrastFailures(light)).toEqual([]);
      // A dark map holds only what changes, so it is checked over the light one
      expect(contrastFailures({ ...light, ...dark })).toEqual([]);
    });

    it('is written in colours the gate can read', () => {
      expect(unreadableTokens(light)).toEqual([]);
      expect(unreadableTokens({ ...light, ...dark })).toEqual([]);
    });
  });

  it('wires the privacy page, which the footer links from the settings', () => {
    expect(tours.siteSettings?.legal).toEqual({
      privacyPage: { lookupSlug: 'privacy' }
    });
    expect(privacyPage(tours)).not.toMatch(/\{\{/);
    expect(privacyPage(tours)).toContain('## Tour signups');
    expect(privacyPage(tours)).toContain('showcase@cdwr.io');
    expect(privacyPage(tours)).toContain('## Visitor statistics');
  });

  it('states the same form retention as the privacy page', () => {
    expect(tours.siteSettings?.forms?.retentionDays).toBe(365);
    expect(privacyPage(tours)).toContain(
      'Messages are deleted 365 days after they were sent.'
    );
  });

  it('sets no custom label on the navigation, since labels are not localized', () => {
    for (const item of tours.navigation ?? []) {
      expect(item).not.toHaveProperty('label');
    }
  });

  describe('its Swedish translation', () => {
    const sv = tours.translations?.['sv'];
    const homeName = (definition?: Pick<typeof tours, 'pages'>) =>
      definition?.pages.find(({ slug }) => slug === 'home')?.name;
    const identity = (definition?: Pick<typeof tours, 'tours'>) =>
      definition?.tours?.map(({ slug, price, departureDate }) => [
        slug,
        price,
        departureDate
      ]);

    it('is the only translation, and the tenant supports its locale', () => {
      expect(Object.keys(tours.translations ?? {})).toEqual(['sv']);
      expect(
        platform.tenants.find(({ slug }) => slug === 'showcase-tours')
          ?.supportedLocales
      ).toEqual(['en', 'sv']);
    });

    it('passes the schema as a twin of the English definition', () => {
      // `result` parsed the whole definition, so the schema held the twin to it
      expect(result.success).toBe(true);
      expect(sv).toBeDefined();
      expect(sv).not.toHaveProperty('translations');
    });

    it('differs from the English in copy', () => {
      expect(homeName(sv)).toBe('Hem');
      expect(homeName(sv)).not.toBe(homeName(tours));
      expect(sv?.tours?.[0]?.title).not.toBe(tours.tours?.[0]?.title);
    });

    it('keeps what identifies a document, and the numbers and dates, as they are', () => {
      expect(sv?.pages.map(({ slug }) => slug)).toEqual(
        tours.pages.map(({ slug }) => slug)
      );
      expect(identity(sv)).toEqual(identity(tours));
      expect(sv?.forms?.map(({ title }) => title)).toEqual(['Contact']);
      expect(sv?.places?.map(({ name, kind }) => [name, kind])).toEqual(
        tours.places?.map(({ name, kind }) => [name, kind])
      );
    });

    it('carries its own privacy text, stating the same retention', () => {
      expect(privacyPage(sv)).toContain('# Integritet');
      expect(privacyPage(sv)).toContain(
        'Meddelanden raderas 365 dagar efter att de skickades.'
      );
    });
  });

  it('leaves no placeholder or draft marker anywhere in the definition', () => {
    expect(text).not.toMatch(
      /\[fill in|\*\*Fill in:\*\*|Draft — review before publishing|\[[A-ZÅÄÖ ]{3,}\]/
    );
  });
});
