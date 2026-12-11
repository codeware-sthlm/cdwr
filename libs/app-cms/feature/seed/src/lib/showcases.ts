import {
  type ShowcaseSlug as ReservedSlug,
  SHOWCASE_LISTING,
  demoEmail
} from '@codeware/shared/util/pure';
import type { SiteDefinition } from '@codeware/shared/util/seed';
import { tours } from '@codeware/shared/util/seed/site-definitions';

import { blog } from './showcases/blog';
import { salon } from './showcases/salon';
import { samfalligheten } from './showcases/samfalligheten';

/**
 * A tenant that shows what the platform hosts: a real site on a cdwr.io
 * subdomain, put back to its definition every night.
 *
 * No password belongs here. The demo login's password is the tenant's own,
 * set and rotated by the platform.
 */
export type Showcase = {
  /** The tenant slug and the deployment name, reserved in `SHOWCASE_SLUGS` */
  slug: ReservedSlug;
  domain: string;
  definition: SiteDefinition;
  /** `null`: the site has no demo login */
  demoUser: { email: string; name: string } | null;
  /** One line for the Showcase page on cdwr.io */
  purpose: string;
  /**
   * Seats on each of the definition's tours. A tour definition leaves capacity
   * out, since it is demo data; a showcase keeps it small, so a visitor can
   * fill a tour and reach the waiting list
   */
  tourCapacity?: number;
};

/** Every showcase tenant. A tenant whose slug is here is a showcase */
export const SHOWCASES = [
  {
    slug: 'showcase-tours',
    domain: SHOWCASE_LISTING['showcase-tours'].domain,
    // Built on each read, so its departures are relative to the apply
    get definition() {
      return tours();
    },
    demoUser: { email: demoEmail('showcase-tours'), name: 'Demo' },
    purpose: SHOWCASE_LISTING['showcase-tours'].purpose,
    tourCapacity: 4
  },
  {
    slug: 'showcase-salon',
    domain: SHOWCASE_LISTING['showcase-salon'].domain,
    // Built on each read, so its post dates are relative to the apply
    get definition() {
      return salon();
    },
    demoUser: { email: demoEmail('showcase-salon'), name: 'Demo' },
    purpose: SHOWCASE_LISTING['showcase-salon'].purpose
  },
  {
    slug: 'showcase-blog',
    domain: SHOWCASE_LISTING['showcase-blog'].domain,
    // Built on each read, so its post dates are relative to the apply
    get definition() {
      return blog();
    },
    demoUser: { email: demoEmail('showcase-blog'), name: 'Demo' },
    purpose: SHOWCASE_LISTING['showcase-blog'].purpose
  },
  {
    slug: 'showcase-samfalligheten',
    domain: SHOWCASE_LISTING['showcase-samfalligheten'].domain,
    // Built on each read, so its post dates are relative to the apply
    get definition() {
      return samfalligheten();
    },
    demoUser: { email: demoEmail('showcase-samfalligheten'), name: 'Demo' },
    purpose: SHOWCASE_LISTING['showcase-samfalligheten'].purpose
  }
] as const satisfies ReadonlyArray<Showcase>;

export type ShowcaseSlug = (typeof SHOWCASES)[number]['slug'];

/** Every reserved slug has an entry here: a slug reserved without one would never be reset */
type Covered = [ReservedSlug] extends [ShowcaseSlug]
  ? true
  : 'a slug in SHOWCASE_SLUGS has no registry entry';
const everyReservedSlugIsAShowcase: Covered = true;
void everyReservedSlugIsAShowcase;

/** The registry entry for a tenant slug, if the tenant is a showcase */
export const showcaseFor = (slug: string): Showcase | undefined =>
  SHOWCASES.find((showcase) => showcase.slug === slug);
