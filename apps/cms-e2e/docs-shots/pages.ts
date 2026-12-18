/** What a page shows, so shots of different sites can be paired */
export type ShotKind =
  'callout' | 'code' | 'index' | 'mermaid' | 'reference' | 'search' | 'section';

export type ReferenceSite = 'astro' | 'nx' | 'payload' | 'starlight';

export type OursShot = {
  /** Used in the file name */
  name: string;
  kind: ShotKind;
  path: string;
  /** Open the search dialog on `path` and type this, instead of a plain shot */
  search?: string;
};

export type ReferenceShot = {
  name: string;
  kind: ShotKind;
  site: ReferenceSite;
  url: string;
};

/** Pages on our cms, served at BASE_URL */
export const ours: OursShot[] = [
  { name: 'index', kind: 'index', path: '/docs' },
  { name: 'platform', kind: 'section', path: '/docs/platform' },
  { name: 'agent-queue', kind: 'mermaid', path: '/docs/agent-queue' },
  {
    name: 'permissions',
    kind: 'reference',
    path: '/docs/platform/permissions'
  },
  {
    name: 'cms-development',
    kind: 'code',
    path: '/docs/platform/cms-development'
  },
  { name: 'cdwr', kind: 'code', path: '/docs/tooling/cdwr' },
  { name: 'nx-payload', kind: 'callout', path: '/docs/packages/nx-payload' },
  { name: 'search', kind: 'search', path: '/docs/platform', search: 'deploy' }
];

/**
 * Pages on other docs sites, to compare against.
 *
 * These URLs move. The attended capture fixes any that redirect or answer 404
 * (the spec logs `skipped <url>: <status>` for those).
 */
export const references: ReferenceShot[] = [
  {
    site: 'starlight',
    name: 'index',
    kind: 'index',
    url: 'https://starlight.astro.build/getting-started/'
  },
  {
    site: 'starlight',
    name: 'reference',
    kind: 'reference',
    url: 'https://starlight.astro.build/reference/configuration/'
  },
  {
    site: 'starlight',
    name: 'code',
    kind: 'code',
    url: 'https://starlight.astro.build/guides/authoring-content/'
  },
  {
    site: 'starlight',
    name: 'callout',
    kind: 'callout',
    url: 'https://starlight.astro.build/components/asides/'
  },
  {
    site: 'astro',
    name: 'index',
    kind: 'index',
    url: 'https://docs.astro.build/en/getting-started/'
  },
  {
    site: 'astro',
    name: 'reference',
    kind: 'reference',
    url: 'https://docs.astro.build/en/reference/configuration-reference/'
  },
  {
    site: 'astro',
    name: 'code',
    kind: 'code',
    url: 'https://docs.astro.build/en/reference/cli-reference/'
  },
  {
    site: 'nx',
    name: 'index',
    kind: 'index',
    url: 'https://nx.dev/docs/getting-started/intro'
  },
  {
    site: 'nx',
    name: 'reference',
    kind: 'reference',
    url: 'https://nx.dev/docs/reference/nx-json'
  },
  {
    site: 'nx',
    name: 'code',
    kind: 'code',
    url: 'https://nx.dev/docs/reference/nx-commands'
  },
  {
    site: 'payload',
    name: 'index',
    kind: 'index',
    url: 'https://payloadcms.com/docs/getting-started/what-is-payload'
  },
  {
    site: 'payload',
    name: 'reference',
    kind: 'reference',
    url: 'https://payloadcms.com/docs/configuration/overview'
  },
  {
    site: 'payload',
    name: 'code',
    kind: 'code',
    url: 'https://payloadcms.com/docs/fields/overview'
  }
];
