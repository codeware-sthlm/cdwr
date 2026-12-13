import { renderLegalTemplate } from '@codeware/app-cms/util/content-templates';
import {
  type BundledStockMediaFile,
  type SiteDefinition,
  isBundledStockMediaFile
} from '@codeware/shared/util/seed';

import { blogPosts } from './blog-posts';
import {
  pageLink,
  privacyFacts,
  showcaseIcon,
  stockPhoto
} from './showcase-helpers';

/**
 * `blog.cdwr.io`: a walker's blog, where the posts are the site. In English,
 * like the cdwr.io that presents it.
 *
 * **From scratch, on purpose.** The starters are built around cards of work
 * and news; a reading site is a short hero over a long list of posts, so the
 * pages are stated here and only the chrome settings follow the starters.
 *
 * **Fictional.** The walker, the routes and the walks are made up. The
 * contact form goes to the showcase inbox.
 *
 * **Photographs.** The platform's generated stock photos, with the platform's
 * own alt text: a hero for the home page and one for each post, and four of
 * the posts' photos again in the About page's collage.
 *
 * **A preset theme.** A theme recipe holds colours, radius and typefaces but
 * no type scale, so large type is not something a custom theme can add. The
 * `lingon` preset, with its serif headings, is the calmest reading look on
 * offer.
 *
 * **Relative post dates.** A function of the time it is built, like the
 * salon: each read of the registry entry dates the posts some days before
 * that moment, so a site reset in the night still spans the past year.
 */

const APP_NAME = 'Slow Miles';
// A mailbox someone reads: the walker is fictional, the visitors are not
const EMAIL = 'showcase@cdwr.io';

const privacy = renderLegalTemplate('privacy', 'en', {
  ...privacyFacts,
  published: true,
  forms: true,
  tenantName: APP_NAME,
  contactEmail: EMAIL,
  themeSwitch: false,
  // Visitors are invited to log in as the demo user
  memberSignIn: true
});

const HOME_HERO: BundledStockMediaFile = 'stock-blog-home-hero-ridgepath.jpg';

export const blog = (now: Date = new Date()): SiteDefinition => {
  const posts = blogPosts(now);

  return {
    name: 'showcase:blog',
    description: 'A walker writing about long walks: routes, gear and notes',

    categories: [
      { name: 'Routes', slug: 'routes' },
      { name: 'Gear', slug: 'gear' },
      { name: 'Notes', slug: 'notes' }
    ],

    // The home hero and every post's hero, as the site's own media
    media: [
      HOME_HERO,
      ...posts.flatMap(({ heroImage }) =>
        heroImage && isBundledStockMediaFile(heroImage.lookupFilename)
          ? [heroImage.lookupFilename]
          : []
      )
    ].map(stockPhoto),

    forms: [
      {
        title: 'Contact',
        fields: [
          {
            blockType: 'text',
            name: 'name',
            label: 'Name',
            required: true,
            width: 3
          },
          {
            blockType: 'email',
            name: 'email',
            label: 'Email',
            required: true,
            width: 3
          },
          {
            blockType: 'textarea',
            name: 'message',
            label: 'Message',
            placeholder:
              'A question about a route, or a walk you would like to share',
            required: true,
            width: 6
          }
        ],
        submitLabel: 'Send',
        confirmation:
          'Thank you! I read every message and answer when I am back from the trail.',
        subject: 'A message from {{email}}',
        emailTo: EMAIL
      }
    ],

    pages: [
      {
        name: 'Home',
        slug: 'home',
        meta: {
          title: 'Slow Miles: a blog about long walks',
          description:
            'Routes, gear and quiet notes from a year of walking slowly, written down so you can follow.'
        },
        layout: [
          {
            blockType: 'hero',
            heading: 'Slow Miles',
            lede: 'A year of long walks, written down. Routes you can follow, gear worth carrying and notes from the trail.',
            media: { lookupFilename: HOME_HERO }
          },
          {
            blockType: 'posts',
            title: 'Latest posts',
            limit: 12
          }
        ]
      },
      {
        name: 'About',
        slug: 'about',
        meta: {
          title: 'About Slow Miles',
          description:
            'Who writes Slow Miles, why the walks are slow and what to expect from the posts.'
        },
        layout: [
          {
            blockType: 'hero',
            heading: 'About',
            lede: 'I walk, and then I write about it.'
          },
          {
            blockType: 'content',
            columns: [
              {
                size: 'two-thirds',
                richText: {
                  markdown:
                    'Slow Miles began as a promise to myself: walk somewhere every week for a year, and write down what I saw. The year is up, and the habit has stayed.\n\nI walk slowly, mostly in forests and along old roads, and I sleep in a tent or a shelter hut when the walk is longer than a day. I am not an expert and I do not chase records. I am someone who found out that the best thinking happens on foot.\n\n## What you will find here\n\n- **Routes**: walks I have done, with enough detail to follow them\n- **Gear**: what I carry, and what I have stopped carrying\n- **Notes**: shorter pieces about the walking itself\n\nThe walker and the walks on this site are made up, for the purpose of showing a reading site on the platform.'
                }
              }
            ]
          },
          {
            blockType: 'gallery',
            layout: 'collage',
            band: 'subtle',
            items: [
              {
                image: { lookupFilename: 'stock-blog-post-lakeshore.jpg' },
                size: 'wide'
              },
              {
                image: { lookupFilename: 'stock-blog-post-frost.jpg' },
                size: 'normal'
              },
              {
                image: { lookupFilename: 'stock-blog-post-coastalpath.jpg' },
                size: 'normal'
              },
              {
                image: { lookupFilename: 'stock-blog-post-forestroad.jpg' },
                size: 'normal'
              }
            ]
          }
        ]
      },
      {
        name: 'Contact',
        slug: 'contact',
        meta: {
          title: 'Contact',
          description:
            'Write to Slow Miles with a question about a route or a walk of your own.'
        },
        layout: [
          {
            blockType: 'form',
            form: { lookupTitle: 'Contact' },
            enableIntro: true,
            introContent: {
              markdown:
                '## Say hello\n\nA question about a route, a tip for a walk or just a note from the trail. I read everything, and answer when I am home.'
            }
          }
        ]
      },
      {
        name: privacy.title,
        slug: 'privacy',
        meta: {
          title: 'Privacy',
          description:
            'What Slow Miles collects when you write to it, and which services help run the site.'
        },
        layout: [
          {
            blockType: 'content',
            columns: [
              { size: 'full', richText: { markdown: privacy.markdown } }
            ]
          }
        ]
      }
    ],

    posts,

    navigation: [pageLink('home'), pageLink('about'), pageLink('contact')],

    siteSettings: {
      general: {
        appName: APP_NAME,
        landingPage: { lookupSlug: 'home' },
        icon: showcaseIcon('showcase-blog'),
        defaultLocale: 'en',
        // One preset: no selector, and no theme cookie to declare
        themes: ['lingon'],
        defaultTheme: 'lingon',
        // The privacy page tells visitors they can switch light and dark
        colorScheme: 'system',
        chrome: 'flat'
      },
      footer: {
        enabled: true,
        variant: 'standard',
        linkSource: 'navigation',
        tagline: 'Slow walks, written down.',
        showCopyright: true,
        copyright: '© {year} Slow Miles',
        showVersion: false
      },
      forms: { retentionDays: 365 },
      legal: { privacyPage: { lookupSlug: 'privacy' } }
    }
  };
};
