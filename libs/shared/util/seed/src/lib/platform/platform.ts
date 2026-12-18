import { SHOWCASE_LISTING } from '@codeware/shared/util/pure';

import type { PlatformDefinition } from '../platform-definition';

import { faq } from './faq';

/**
 * The platform: its tenants, their users, the shared vocabularies editors
 * pick labels from, the stock photo library, the FAQ and what self-serve
 * signup needs.
 *
 * One platform for both development and preview — `seed()` applies it with
 * `applyPlatformDefinition`, then applies the site definition of each tenant
 * whose `seedSiteIn` names the environment.
 */
export const platform = {
  emailName: 'Codeware CMS',
  // Every e2e request comes from one address, so the seeded databases (e2e,
  // local dev) allow more; previews keep the default
  humanCheckRateLimit: 1000,
  labels: [
    { type: 'stock-subject', name: 'vineyard hut', icon: 'PhotoIcon' },
    { type: 'stock-subject', name: 'river valley', icon: 'PhotoIcon' },
    { type: 'stock-subject', name: 'rolling hills', icon: 'PhotoIcon' },
    { type: 'stock-subject', name: 'terraces', icon: 'PhotoIcon' },
    { type: 'stock-subject', name: 'village', icon: 'PhotoIcon' },
    { type: 'stock-subject', name: 'vine rows', icon: 'PhotoIcon' },
    { type: 'place-kind', name: 'hotel', icon: 'HomeModernIcon' },
    { type: 'place-kind', name: 'activity', icon: 'MapIcon' }
  ],

  stockMedia: [
    {
      filename: 'stock-hut-1.jpg',
      alt: 'A vineyard hut among green vines above a wide plain',
      subject: 'vineyard hut',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-hut-2.jpg',
      alt: 'A stone vineyard hut on a slope under soft overcast light',
      subject: 'vineyard hut',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-rivervalley-1.jpg',
      alt: 'A river loop below vineyard slopes, village on the bend',
      subject: 'river valley',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-rivervalley-2.jpg',
      alt: 'A river loop seen over a dry stone wall from the vineyards',
      subject: 'river valley',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-rollinghills-2.jpg',
      alt: 'Rolling vineyard country framed by vine leaves',
      subject: 'rolling hills',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-terraces-1.jpg',
      alt: 'Steep terraced vineyards above a valley town',
      subject: 'terraces',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-terraces-2.jpg',
      alt: 'Terraced vineyard slopes under a pale overcast sky',
      subject: 'terraces',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-terraces-3.jpg',
      alt: 'Layered vineyard terraces rising up a valley side',
      subject: 'terraces',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-village-1.jpg',
      alt: 'A wine village with a church spire below green slopes',
      subject: 'village',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-village-2.jpg',
      alt: 'Red tiled roofs of a wine village seen through vine leaves',
      subject: 'village',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-village-3.jpg',
      alt: 'A village church spire above the vineyards',
      subject: 'village',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-vinerows-1.jpg',
      alt: 'Trellised vine rows running toward distant hills',
      subject: 'vine rows',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-vinerows-2.jpg',
      alt: 'Vine rows behind a dry stone wall on a hillside',
      subject: 'vine rows',
      credit: 'FLUX 1.1 pro ultra via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-home-hero-skerry-dusk.jpg',
      alt: 'Sea kayaks drawn up on a granite skerry on a calm summer evening',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-trailweek-ridge.jpg',
      alt: 'A footpath along a bare rock ridge above a blue bay',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-kayakweekend-skerries.jpg',
      alt: 'Two kayaks paddling between bare rock islands in an archipelago',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-jamtland-fellhut.jpg',
      alt: 'A small wooden mountain hut on open fell above the tree line',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-bohuslan-granite.jpg',
      alt: 'A sea kayak gliding past rounded granite rocks on the Bohuslän coast',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-paddleandtrail-fjord.jpg',
      alt: 'A kayak pulled up on a fjord shore below a wooded hillside trail',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-expedition-opensea.jpg',
      alt: 'A lone sea kayak on open water with rocky islands on the horizon',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-about-group-trail.jpg',
      alt: 'Hikers with daypacks walking in single file along a fell trail',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-about-hut-stove.jpg',
      alt: 'A pot on a cast-iron wood stove inside a bright mountain hut',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-about-kayak-deck.jpg',
      alt: 'The loaded deck of a sea kayak with dry bags under bungee cords',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-about-boots-jetty.jpg',
      alt: 'Hiking boots side by side on the planks of a wooden jetty',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-news-newloop.jpg',
      alt: 'A trail looping through pine forest and over bare rock towards a bay',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-news-packing.jpg',
      alt: 'Hiking gear laid out on a wooden floor: rain jacket, headlamp, socks and rucksack',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-tours-news-firstpaddle.jpg',
      alt: 'Beginner paddlers in life jackets sitting in kayaks in a sheltered bay',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-home-hero-ridgepath.jpg',
      alt: 'A narrow path along a grassy mountain ridge at dawn with mist in the valleys',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-post-frost.jpg',
      alt: 'A frosted ridge in early morning with a footpath leading up towards the mountains',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-post-nomap.jpg',
      alt: 'A wooden waymark post at a fork in a trail across open moorland',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-post-lakeshore.jpg',
      alt: 'A path along a still lake shore with birches and open fells beyond',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-post-boots.jpg',
      alt: 'Well-worn leather walking boots on a granite rock by the sea',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-post-drovers.jpg',
      alt: 'An old cattle track between low stone walls running down towards the coast',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-post-pack.jpg',
      alt: 'A stove, water bottle, rolled jacket and notebook laid out on a coastal rock',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-post-firstnight.jpg',
      alt: 'A small tent on a grassy headland above a calm sea at twilight',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-post-waterproofs.jpg',
      alt: 'A dark green rain jacket hanging from a fence post by a coastal meadow',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-post-forestroad.jpg',
      alt: 'A gravel road leaving a pine forest onto open fell with lakes ahead',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-post-notebook.jpg',
      alt: 'A closed notebook and a pencil on a flat stone beside a trail',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-post-coastalpath.jpg',
      alt: 'A narrow path along a low grassy cliff above a calm sea in early spring',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    },
    {
      filename: 'stock-blog-post-beginagain.jpg',
      alt: 'A path leading across open hills towards distant mountains under a wide sky',
      credit: 'Nano Banana 2 via Replicate',
      licence: 'AI generated — commercial use permitted'
    }
  ],

  faq,

  tenants: [
    {
      name: 'cdwr.io',
      slug: 'cdwr-io',
      // Matches its Infisical folder and the `cdwr-cms-cdwr-io` Fly app
      deployment: 'cdwr-io',
      apiKey: '9d5316b1-0298-4113-904c-6cc10fcacb6c',
      description: 'cdwr platform showcase.',
      locale: 'en',
      supportedLocales: ['en'],
      // Production gets its site from `apply-site`
      seedSiteIn: ['development']
    },
    {
      name: 'codeware.se',
      slug: 'codeware',
      // Matches `TENANT_ID=codeware`, the id it has in Infisical and production
      deployment: 'codeware',
      apiKey: '81a86960-43e4-4e7d-ab4f-166c5c168183',
      description: 'Konsultverksamheten — systemutveckling och teknisk ledning',
      locale: 'sv',
      supportedLocales: ['sv'],
      // Production gets its site from `apply-site`
      seedSiteIn: ['development']
    },
    {
      name: 'kajstroberg.se',
      slug: 'ks-vininfo',
      // Matches `TENANT_ID=ks-vininfo`, the id it has in Infisical and production
      deployment: 'ks-vininfo',
      apiKey: '0adc168c-4eb7-4052-b5c6-5899a4c07ea2',
      description: 'Kaj Ströbergs vinresor',
      locale: 'sv',
      supportedLocales: ['sv'],
      // Production was seeded once and is the editors' own now
      seedSiteIn: ['development']
    },
    {
      // A showcase tenant: name and description from the public listing, the
      // rest by hand because this lib cannot import the cms showcase registry
      name: SHOWCASE_LISTING['showcase-tours'].name,
      slug: 'showcase-tours',
      // Not a key an earlier slug had (`resor`, `tours`): a database seeded
      // before a rename still holds that tenant, and two tenants must not
      // share a key. The same goes for the other three showcases
      apiKey: '3b7e5a92-8c14-4d6f-9a21-c5e0f7b3d846',
      description: SHOWCASE_LISTING['showcase-tours'].purpose,
      locale: 'en',
      supportedLocales: ['en', 'sv'],
      // Tested locally; production gets its site from `reset-showcase`. The
      // same goes for the other three showcases
      seedSiteIn: ['development']
    },
    {
      // A showcase tenant, like `showcase-tours`
      name: SHOWCASE_LISTING['showcase-salon'].name,
      slug: 'showcase-salon',
      apiKey: 'a4c81e57-2f9b-4630-b8d5-71e3c0a6f924',
      description: SHOWCASE_LISTING['showcase-salon'].purpose,
      locale: 'en',
      supportedLocales: ['en'],
      seedSiteIn: ['development']
    },
    {
      // A showcase tenant, like `showcase-tours`
      name: SHOWCASE_LISTING['showcase-blog'].name,
      slug: 'showcase-blog',
      apiKey: 'd2f6083b-94a1-4e7c-a35b-8e0c1f7d6b29',
      description: SHOWCASE_LISTING['showcase-blog'].purpose,
      locale: 'en',
      supportedLocales: ['en'],
      seedSiteIn: ['development']
    },
    {
      // A showcase tenant, like `showcase-tours`
      name: SHOWCASE_LISTING['showcase-samfalligheten'].name,
      slug: 'showcase-samfalligheten',
      apiKey: '5e9a3c71-b06d-4f28-8c4e-2a7d1b9f0e63',
      description: SHOWCASE_LISTING['showcase-samfalligheten'].purpose,
      locale: 'sv',
      supportedLocales: ['sv'],
      seedSiteIn: ['development']
    },
    {
      name: 'Moon',
      slug: 'moon',
      // Matches `TENANT_ID=moon`, which development runs tenant mode as
      deployment: 'moon',
      apiKey: 'b9c2fb25-df77-4304-a60a-028779a2cb37',
      description:
        'A moon is a natural satellite that orbits a planet or other celestial body larger than itself.',
      locale: 'en',
      supportedLocales: ['en', 'sv'],
      // The only site a preview seeds
      seedSiteIn: ['development', 'preview']
    },
    {
      name: 'Star',
      slug: 'star',
      apiKey: 'a76d0168-f9b2-48d2-bc57-96e45aaf8542',
      description:
        'A star is a luminous spherical celestial body composed primarily of hydrogen and helium gas that generates energy through nuclear fusion in its core.',
      locale: 'en',
      supportedLocales: ['en'],
      seedSiteIn: ['development']
    }
  ],

  users: [
    {
      name: 'System User',
      description: 'Access to manage the whole system',
      email: 'system@local.dev',
      role: 'system-user',
      locale: 'en',
      tenants: []
    },
    {
      name: 'Black Hole',
      description: 'Admin access to all workspaces',
      email: 'black@local.dev',
      role: 'user',
      locale: 'en',
      tenants: [
        { lookupSlug: 'star', role: 'admin' },
        { lookupSlug: 'moon', role: 'admin' }
      ]
    },
    {
      name: 'Space Station',
      description: 'User access to all workspaces',
      email: 'iss@local.dev',
      role: 'user',
      locale: 'en',
      tenants: [
        { lookupSlug: 'star', role: 'user' },
        { lookupSlug: 'moon', role: 'user' }
      ]
    },
    {
      name: 'Antares Star',
      description: 'Administrator access to Star',
      email: 'antares@local.dev',
      role: 'user',
      locale: 'en',
      tenants: [{ lookupSlug: 'star', role: 'admin' }]
    },
    {
      name: 'Vega Star',
      description: 'User access to Star',
      email: 'vega@local.dev',
      role: 'user',
      locale: 'en',
      tenants: [{ lookupSlug: 'star', role: 'user' }]
    },
    {
      name: 'Titan Moon',
      description: 'Administrator access to Moon, writes its custom components',
      email: 'titan@local.dev',
      role: 'user',
      locale: 'en',
      tenants: [{ lookupSlug: 'moon', role: 'admin', componentDeveloper: true }]
    },
    {
      name: 'Luna Moon',
      description: 'Reads members-only content on Moon, no admin access',
      email: 'luna@local.dev',
      role: 'user',
      locale: 'en',
      tenants: [{ lookupSlug: 'moon', role: 'reader' }]
    },
    {
      name: 'Agnes Björk',
      description:
        'Reads the members-only area of Samfälligheten, no admin access',
      email: 'agnes@local.dev',
      role: 'user',
      locale: 'sv',
      tenants: [{ lookupSlug: 'showcase-samfalligheten', role: 'reader' }]
    },
    {
      name: 'Phobos Moon',
      description: 'User access to Moon',
      email: 'phobos@local.dev',
      role: 'user',
      locale: 'en',
      tenants: [{ lookupSlug: 'moon', role: 'user' }]
    }
  ],

  // Open from the first boot, so a preview takes a signup without anyone
  // first opening the admin. The notice lands in whatever inbox the
  // environment's SMTP points at
  signup: {
    open: true,
    notifyEmail: 'system@local.dev',
    inviteCodes: [
      {
        code: 'SEED-MANY-0000-0001',
        note: 'Seeded for development and preview; enough uses for a whole branch',
        maxUses: 100
      },
      {
        // Typed as ONCE it reads the same: the code treats O as 0
        code: 'SEED-0NCE-0000-0001',
        note: 'Seeded for development and preview; one use, to see a spent code refused',
        maxUses: 1
      }
    ]
  }
} as const satisfies PlatformDefinition;

/** A tenant slug the platform states. */
export type PlatformTenantSlug = (typeof platform)['tenants'][number]['slug'];
