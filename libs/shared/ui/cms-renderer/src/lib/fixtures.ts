import type {
  Media,
  Place,
  PlatformLabel,
  Post,
  StockMedia,
  Tour
} from '@codeware/shared/util/payload-types';

/**
 * Typed stand-ins for the payload documents the stories and galleries render.
 *
 * Each builder fills the fields a generated type requires with neutral
 * defaults, so a story names only what it shows and a renamed field fails the
 * story instead of hiding behind a cast. Only stories and galleries import
 * these and they are not part of the lib's public api, but the galleries
 * render on tenant sites, so a default a gallery leaves in place ships there.
 * An override that is explicitly `undefined` replaces the default, so pass
 * only the fields you have.
 */

const timestamps = {
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
};

const emptyRichText = {
  root: {
    type: 'root',
    version: 1,
    children: [],
    direction: 'ltr',
    format: '',
    indent: 0
  }
} satisfies Post['content'];

const labelDefaults = {
  id: 1,
  type: 'place-kind',
  name: 'label',
  icon: 'TagIcon',
  ...timestamps
} satisfies PlatformLabel;

const mediaDefaults = {
  id: 1,
  ...timestamps
} satisfies Omit<Media, 'alt'>;

const stockMediaDefaults = {
  id: 1,
  ...timestamps
} satisfies Omit<StockMedia, 'alt'>;

const placeDefaults = {
  id: 1,
  name: 'Place',
  kind: 1,
  ...timestamps
} satisfies Place;

const postDefaults = {
  id: 1,
  title: 'Post',
  visibility: 'public',
  content: emptyRichText,
  ...timestamps
} satisfies Post;

const tourDefaults = {
  id: 1,
  title: 'Tour',
  slug: 'tour',
  heroImage: { relationTo: 'stock-media', value: 1 },
  summary: '',
  destination: '',
  intent: 'booking',
  price: 0,
  currency: 'EUR',
  ...timestamps
} satisfies Tour;

export const fixtureLabel = (
  overrides: Partial<PlatformLabel> = {}
): PlatformLabel => ({ ...labelDefaults, ...overrides });

// `alt` has no default, so an example without one fails here rather than
// passing the a11y stories as a decorative image
export const fixtureMedia = (
  overrides: Partial<Media> & Pick<Media, 'alt'>
): Media => ({ ...mediaDefaults, ...overrides });

export const fixtureStockMedia = (
  overrides: Partial<StockMedia> & Pick<StockMedia, 'alt'>
): StockMedia => ({ ...stockMediaDefaults, ...overrides });

export const fixturePlace = (overrides: Partial<Place> = {}): Place => ({
  ...placeDefaults,
  ...overrides
});

export const fixturePost = (overrides: Partial<Post> = {}): Post => ({
  ...postDefaults,
  ...overrides
});

export const fixtureTour = (overrides: Partial<Tour> = {}): Tour => ({
  ...tourDefaults,
  ...overrides
});
