/**
 * The showcase tenants: public demo sites put back to their definition every
 * night. The registry in `@codeware/app-cms/feature/seed` holds one entry per
 * slug here, and the build fails when the two differ.
 *
 * Kept apart from the registry, which builds whole site definitions, so signup
 * and the CLI can reserve and offer the slugs without loading the seed.
 */
/**
 * What every showcase slug and deployment name starts with. Signup refuses it,
 * so a future showcase can never be taken by a customer first
 */
export const SHOWCASE_PREFIX = 'showcase-';

/** A slug without the prefix fails to compile */
export const SHOWCASE_SLUGS = [
  'showcase-tours',
  'showcase-salon',
  'showcase-blog',
  'showcase-samfalligheten'
] as const satisfies ReadonlyArray<`${typeof SHOWCASE_PREFIX}${string}`>;

export type ShowcaseSlug = (typeof SHOWCASE_SLUGS)[number];

/** What a visitor is told about a showcase, for the cdwr.io page that lists them */
export type ShowcaseListing = {
  /** What the site calls itself */
  name: string;
  /** The public address, which doesn't carry the slug's prefix */
  domain: string;
  /** One line on what the site shows */
  purpose: string;
  /**
   * Its mark: a `@heroicons/react/20/solid` name and a Tailwind colour. The
   * cdwr.io card draws it, and the site's own icon is rendered from it
   */
  brand: { icon: string; color: string };
};

/** Every showcase's public facts. A slug without an entry fails to compile */
export const SHOWCASE_LISTING = {
  'showcase-tours': {
    name: 'Spår & Skär',
    domain: 'tours.cdwr.io',
    purpose: 'A small travel company with tours, signups and a waiting list',
    brand: { icon: 'GlobeEuropeAfricaIcon', color: 'sky-500' }
  },
  'showcase-salon': {
    name: 'Salong Lövnäsby',
    domain: 'salon.cdwr.io',
    purpose: 'A local service company with services, news and a contact form',
    brand: { icon: 'ScissorsIcon', color: 'rose-500' }
  },
  'showcase-blog': {
    name: 'Slow Miles',
    domain: 'blog.cdwr.io',
    purpose: 'A writer with posts and categories',
    brand: { icon: 'PencilSquareIcon', color: 'amber-500' }
  },
  'showcase-samfalligheten': {
    name: 'Samfälligheten',
    domain: 'samfalligheten.cdwr.io',
    purpose: "A property owners' association with notices and a members' area",
    brand: { icon: 'HomeModernIcon', color: 'teal-500' }
  }
} as const satisfies Record<ShowcaseSlug, ShowcaseListing>;

/** Whether a tenant slug or deployment name is one of the showcases */
export const isShowcaseSlug = (slug: string): slug is ShowcaseSlug =>
  (SHOWCASE_SLUGS as ReadonlyArray<string>).includes(slug);

/** Whether a deployment name is reserved for showcases, existing or future */
export const isShowcaseDeployment = (name: string): boolean =>
  name.startsWith(SHOWCASE_PREFIX);

/**
 * The shared demo login of a showcase. Derived from its domain, so the users
 * collection can tell a demo user from its email alone
 */
export const demoEmail = (slug: ShowcaseSlug): string =>
  `demo@${SHOWCASE_LISTING[slug].domain}`;

/**
 * The mailbox a showcase's mail goes to until the platform settings name
 * another, and whenever they can't be read. A shared mailbox on codeware.se:
 * cdwr.io has no mail, so it bounced there
 */
export const SHOWCASE_MAIL_SINK_DEFAULT = 'showcase@codeware.se';

/** Whether an email is the demo login of a showcase */
export const isShowcaseDemoEmail = (email: unknown): boolean =>
  typeof email === 'string' &&
  SHOWCASE_SLUGS.some((slug) => demoEmail(slug) === email.trim().toLowerCase());
