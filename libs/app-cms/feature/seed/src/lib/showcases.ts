import {
  type ShowcaseSlug as ReservedSlug,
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
    slug: 'tours',
    domain: 'tours.cdwr.io',
    // Built on each read, so its departures are relative to the apply
    get definition() {
      return tours();
    },
    demoUser: { email: demoEmail('tours'), name: 'Demo' },
    purpose: 'A small travel company with tours, signups and a waiting list',
    tourCapacity: 4
  },
  {
    slug: 'salon',
    domain: 'salon.cdwr.io',
    // Built on each read, so its post dates are relative to the apply
    get definition() {
      return salon();
    },
    demoUser: { email: demoEmail('salon'), name: 'Demo' },
    purpose: 'A local service company with services, news and a contact form'
  },
  {
    slug: 'blog',
    domain: 'blog.cdwr.io',
    // Built on each read, so its post dates are relative to the apply
    get definition() {
      return blog();
    },
    demoUser: { email: demoEmail('blog'), name: 'Demo' },
    purpose: 'A writer with posts and categories'
  },
  {
    slug: 'samfalligheten',
    domain: 'samfalligheten.cdwr.io',
    // Built on each read, so its post dates are relative to the apply
    get definition() {
      return samfalligheten();
    },
    demoUser: { email: demoEmail('samfalligheten'), name: 'Demo' },
    purpose: "A property owners' association with notices and a members' area"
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
