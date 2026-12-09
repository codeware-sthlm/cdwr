/**
 * The showcase tenants: public demo sites put back to their definition every
 * night. The registry in `@codeware/app-cms/feature/seed` holds one entry per
 * slug here, and the build fails when the two differ.
 *
 * Kept apart from the registry, which builds whole site definitions, so signup
 * and the CLI can reserve and offer the slugs without loading the seed.
 */
export const SHOWCASE_SLUGS = [
  'tours',
  'salon',
  'blog',
  'samfalligheten'
] as const;

export type ShowcaseSlug = (typeof SHOWCASE_SLUGS)[number];

/** What a visitor is told about a showcase, for the cdwr.io page that lists them */
export type ShowcaseListing = {
  /** What the site calls itself */
  name: string;
  domain: string;
  /** One line on what the site shows */
  purpose: string;
};

const listing = (
  slug: ShowcaseSlug,
  name: string,
  purpose: string
): ShowcaseListing => ({ name, domain: `${slug}.cdwr.io`, purpose });

/** Every showcase's public facts. A slug without an entry fails to compile */
export const SHOWCASE_LISTING = {
  tours: listing(
    'tours',
    'Ripa & Paddel',
    'A small travel company with tours, signups and a waiting list'
  ),
  salon: listing(
    'salon',
    'The Salon',
    'A local service company with services, news and a contact form'
  ),
  blog: listing('blog', 'The Long Way', 'A writer with posts and categories'),
  samfalligheten: listing(
    'samfalligheten',
    'Samfälligheten',
    "A property owners' association with notices and a members' area"
  )
} as const satisfies Record<ShowcaseSlug, ShowcaseListing>;

/** Whether a tenant slug or deployment name is a showcase's */
export const isShowcaseSlug = (slug: string): slug is ShowcaseSlug =>
  (SHOWCASE_SLUGS as ReadonlyArray<string>).includes(slug);

/**
 * The shared demo login of a showcase. Derived from the slug, so the users
 * collection can tell a demo user from its email alone
 */
export const demoEmail = (slug: ShowcaseSlug): string => `demo@${slug}.cdwr.io`;

/** Whether an email is the demo login of a showcase */
export const isShowcaseDemoEmail = (email: unknown): boolean =>
  typeof email === 'string' &&
  SHOWCASE_SLUGS.some((slug) => demoEmail(slug) === email.trim().toLowerCase());
