/**
 * The showcase tenants: public demo sites put back to their definition every
 * night. The registry in `@codeware/app-cms/feature/seed` holds one entry per
 * slug here, and the build fails when the two differ.
 *
 * Kept apart from the registry, which builds whole site definitions, so signup
 * and the CLI can reserve and offer the slugs without loading the seed.
 */
export const SHOWCASE_SLUGS = [
  'resor',
  'salon',
  'blogg',
  'samfalligheten'
] as const;

export type ShowcaseSlug = (typeof SHOWCASE_SLUGS)[number];

/** Whether a tenant slug or deployment name is a showcase's */
export const isShowcaseSlug = (slug: string): slug is ShowcaseSlug =>
  (SHOWCASE_SLUGS as ReadonlyArray<string>).includes(slug);
