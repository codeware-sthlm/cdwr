import type {
  PlatformTenantSlug,
  SiteDefinition
} from '@codeware/shared/util/seed';
import {
  cdwrIo,
  codewareSe,
  ksVininfo,
  moon,
  star
} from '@codeware/shared/util/seed/site-definitions';

import { showcaseFor } from './showcases';

/** A showcase's definition from the registry, so the seed and the registry cannot drift */
const showcaseDefinition = (slug: string): SiteDefinition => {
  const entry = showcaseFor(slug);
  if (!entry) {
    throw new Error(`No showcase '${slug}' in the showcase registry`);
  }
  return entry.definition;
};

/**
 * Which definition fills which seeded workspace.
 *
 * A map rather than a field on the fixture: the tenant entry states identity —
 * name, slug, api key — and a module path in it would be a string nothing
 * checks. Here the compiler does.
 *
 * Exhaustive: a tenant the platform definition states without an entry here
 * fails to compile.
 */
export const SITE_BY_TENANT: Record<PlatformTenantSlug, SiteDefinition> = {
  'cdwr-io': cdwrIo,
  codeware: codewareSe,
  'ks-vininfo': ksVininfo,
  // A getter, like its registry entry: departures relative to each seed
  get 'showcase-tours'() {
    return showcaseDefinition('showcase-tours');
  },
  // A getter, like its registry entry: post dates relative to each seed
  get 'showcase-salon'() {
    return showcaseDefinition('showcase-salon');
  },
  // A getter too: the blog's posts are dated relative to each seed
  get 'showcase-blog'() {
    return showcaseDefinition('showcase-blog');
  },
  // A getter, like its registry entry: post dates relative to each seed
  get 'showcase-samfalligheten'() {
    return showcaseDefinition('showcase-samfalligheten');
  },
  moon,
  star
};
