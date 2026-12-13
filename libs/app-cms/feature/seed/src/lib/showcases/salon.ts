import { renderLegalTemplate } from '@codeware/app-cms/util/content-templates';
import type {
  MediaDefinition,
  SiteDefinition
} from '@codeware/shared/util/seed';

import { buildStarterDefinition } from '../starters/build-starter-definition';

import {
  bundledPhoto,
  daysAgo,
  pageLink,
  privacyFacts,
  showcaseIcon
} from './showcase-helpers';

/**
 * `salon.cdwr.io`: a hair salon in a Swedish town, as a customer would
 * finish the `business` starter in its first month. In English, like the
 * cdwr.io that presents it.
 *
 * **From the starter, on purpose.** The definition starts from what a new
 * customer gets and replaces what they would: every page, the form, the
 * navigation and the look. Only the starter's chrome and locale settings
 * survive, and that gap is what the starter review learns from.
 *
 * **Fictional.** The salon, the town, the people and the testimonials are
 * made up. The phone number is from the series PTS keeps for fiction, and
 * every address on the site is the showcase inbox, never a real salon.
 *
 * **Generated photographs.** The salon's own images are generated and ship
 * with the seed, served without authentication like the site itself.
 *
 * **Relative post dates.** A function of the time it is built, so each read
 * of the registry entry dates the posts some days before that moment and a
 * site reset in the night still reads as recent. A post's date is written
 * when it is created and never compared after.
 */

const APP_NAME = 'Salong Lövnäsby';
// A mailbox someone reads: the salon is fictional, its visitors are not
const EMAIL = 'showcase@cdwr.io';
// The 070-1740 6xx series is reserved for fiction by PTS
const PHONE = '+46 70-174 06 52';
const ADDRESS = 'Kardborregränd 4, Lövnäsby, Sweden';

const starter = buildStarterDefinition({
  purpose: 'business',
  theme: 'lingon',
  appName: APP_NAME,
  email: EMAIL,
  locale: 'en',
  pages: ['about', 'news', 'contact', 'privacy'],
  privacy: privacyFacts
});

const media: Array<MediaDefinition> = [
  bundledPhoto(
    'salon-home-hero-studio.jpg',
    'A bright hair salon with a row of styling chairs facing round mirrors'
  ),
  bundledPhoto(
    'salon-service-cuts.jpg',
    'Scissors and a comb on a wooden counter beside cut locks of hair'
  ),
  bundledPhoto(
    'salon-service-colour.jpg',
    'A colour bowl with a tint brush and folded foil sheets on a trolley'
  ),
  bundledPhoto(
    'salon-service-barber.jpg',
    'A black barber chair with a rolled towel, a razor and a beard brush'
  ),
  bundledPhoto(
    'salon-about-window-street.jpg',
    'A shop window seen from inside, with a quiet town street outside'
  ),
  bundledPhoto(
    'salon-about-lights.jpg',
    'Pendant lights hanging over the styling stations'
  ),
  bundledPhoto(
    'salon-about-basins.jpg',
    'A row of black wash basins with reclining chairs along a light wall'
  ),
  bundledPhoto(
    'salon-about-benchtop.jpg',
    'A wooden station counter with brushes, combs and a jar of clips'
  ),
  bundledPhoto(
    'salon-news-thursdays.jpg',
    'The salon in the evening with the lamps lit and dusk in the windows'
  ),
  bundledPhoto(
    'salon-news-nora-back.jpg',
    'A wooden booster seat on a styling chair in front of a mirror'
  ),
  bundledPhoto(
    'salon-news-colour-range.jpg',
    'A shelf with a few unlabelled bottles and tubes of hair colour'
  ),
  bundledPhoto(
    'salon-news-giftcard.jpg',
    'A parcel wrapped in plain paper and linen string on the reception counter'
  )
];

const bookAction = {
  link: {
    type: 'custom' as const,
    url: '/contact',
    label: 'Book a time',
    newTab: false
  },
  emphasis: 'primary' as const
};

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

export const salon = (now: Date = new Date()): SiteDefinition => ({
  ...starter,
  name: 'showcase:salon',
  description: 'A hair salon in Lövnäsby: cuts, colour and beard care',

  media,

  customThemes: [
    {
      name: 'Salong Lövnäsby',
      slug: 'salon',
      // Warm terracotta on stone, with a serif heading that reads as a salon
      // rather than an app
      recipe: {
        baseFamily: 'stone',
        brandFamily: 'orange',
        surface: 'flat',
        radius: '1rem',
        linkShade: { light: '700', dark: '400' },
        primarySource: 'brand',
        linkSource: 'brand',
        chartSource: 'brand',
        fontBody: 'inter',
        fontHeading: 'fraunces'
      }
    }
  ],

  reusableContent: [
    {
      // A reusable entry takes no testimonial block, so the quotes are text
      title: 'Testimonials',
      layout: [
        {
          blockType: 'content',
          band: 'subtle',
          columns: [
            {
              size: 'full',
              richText: { markdown: '## What our customers say' }
            },
            {
              size: 'one-third',
              richText: {
                markdown:
                  '> The first time in ages I walked out with exactly the cut I asked for.\n\n**Maria**, a customer since 2021'
              }
            },
            {
              size: 'one-third',
              richText: {
                markdown:
                  '> Calm, warm and no fuss. Leo takes the time to listen before the scissors come out.\n\n**Johan**, a customer since 2019'
              }
            },
            {
              size: 'one-third',
              richText: {
                markdown:
                  '> I have had my hair coloured here for five years and never once regretted it.\n\n**Aisha**, a customer since 2020'
              }
            }
          ]
        }
      ]
    }
  ],

  forms: [
    {
      title: 'Contact',
      fields: [
        {
          blockType: 'text',
          name: 'name',
          label: 'Name',
          required: true,
          width: 6
        },
        {
          blockType: 'email',
          name: 'email',
          label: 'Email',
          required: true,
          width: 3
        },
        {
          blockType: 'text',
          name: 'phone',
          label: 'Phone',
          width: 3
        },
        {
          blockType: 'textarea',
          name: 'message',
          label: 'Message',
          placeholder: 'Which treatment, and which days suit you?',
          required: true,
          width: 6
        }
      ],
      submitLabel: 'Send',
      confirmation:
        'Thank you! We will call or email within one working day to confirm a time.',
      subject: 'Booking request from {{email}}',
      emailTo: EMAIL
    }
  ],

  pages: [
    {
      name: 'Home',
      slug: 'home',
      meta: {
        title: 'Salong Lövnäsby: cuts, colour and beard care',
        description:
          'A hair salon in the middle of Lövnäsby. Cuts, colour and beard care for all ages, with time for a chat first.'
      },
      layout: [
        {
          blockType: 'hero',
          badge: 'Hairdressers in Lövnäsby since 2012',
          heading: 'Cut for the way you live',
          lede: 'Cuts, colour and beard care in the middle of Lövnäsby. We always start by listening, and you leave with a style you can manage at home.',
          media: { lookupFilename: 'salon-home-hero-studio.jpg' },
          actions: [
            bookAction,
            {
              link: {
                type: 'custom',
                url: '/prices',
                label: 'See prices',
                newTab: false
              },
              emphasis: 'secondary'
            }
          ]
        },
        {
          blockType: 'feature-cards',
          eyebrow: 'Services',
          band: 'subtle',
          heading: 'What we do best',
          intro:
            'Everything is done by trained hairdressers, with products we use ourselves.',
          columns: '3',
          items: [
            {
              brand: { icon: 'ScissorsIcon' },
              title: 'Cuts',
              description:
                'Women, men and children. Wash, cut and style, and tips on keeping the shape.'
            },
            {
              brand: { icon: 'SwatchIcon' },
              title: 'Colour and highlights',
              description:
                'Full colour, highlights and toning. We do a strand test first, so you know what you get.'
            },
            {
              brand: { icon: 'SparklesIcon' },
              title: 'Beards and occasions',
              description:
                'Beard trims with a hot towel, and updos for weddings and parties.'
            }
          ]
        },
        {
          blockType: 'callout',
          showMark: false,
          heading: 'Opening hours',
          body: 'Monday to Friday 9–18, Thursdays until 20. Saturday 10–15. Closed on Sundays. Drop in when a chair is free, or book through the form or by phone.',
          showLink: true,
          link: {
            type: 'custom',
            url: '/contact',
            label: 'Book a time',
            newTab: false
          }
        },
        {
          blockType: 'reusable-content',
          reusableContent: { lookupTitle: 'Testimonials' }
        }
      ]
    },
    {
      name: 'Services',
      slug: 'services',
      meta: {
        title: 'Services',
        description: 'Cuts, colour, beard care and updos at Salong Lövnäsby.'
      },
      layout: [
        {
          blockType: 'hero',
          heading: 'Services',
          lede: 'Every visit starts with a chat about what you want and how you live with your hair day to day.'
        },
        {
          blockType: 'feature-section',
          eyebrow: 'Cuts',
          heading: 'A cut that lasts until next time',
          intro:
            'We cut for the way your hair falls and how you look after it at home, not for the trend of the day.',
          media: { lookupFilename: 'salon-service-cuts.jpg' },
          subFeatures: [
            {
              title: 'Women and men',
              body: 'Wash, cut and style. About 45 minutes.'
            },
            {
              title: 'Children up to 12',
              body: 'No rush, and a parent is welcome in the chair next to them.'
            },
            {
              title: 'Fringe and neckline',
              body: 'A quick tidy-up between cuts, no booking needed.'
            }
          ]
        },
        {
          blockType: 'feature-section',
          band: 'subtle',
          eyebrow: 'Colour',
          heading: 'Colour that suits you',
          intro:
            'We do a strand test and an allergy test two days before your first colour.',
          media: { lookupFilename: 'salon-service-colour.jpg' },
          subFeatures: [
            {
              title: 'Full colour',
              body: 'An even tone from root to tip, or the same colour as last time.'
            },
            {
              title: 'Highlights and balayage',
              body: 'Lighter sections that grow out softly.'
            },
            {
              title: 'Toning',
              body: 'Freshens up a colour that has faded, in half an hour.'
            }
          ]
        },
        {
          blockType: 'feature-section',
          eyebrow: 'Beards and occasions',
          heading: 'For everyday and the big days',
          media: { lookupFilename: 'salon-service-barber.jpg' },
          subFeatures: [
            {
              title: 'Beard care',
              body: 'Trim, shape and a hot towel.'
            },
            {
              title: 'Updos',
              body: 'For weddings, graduations and parties. A trial updo is included.'
            }
          ]
        },
        {
          blockType: 'reusable-content',
          reusableContent: { lookupTitle: 'Testimonials' }
        }
      ]
    },
    {
      name: 'Prices',
      slug: 'prices',
      meta: {
        title: 'Prices',
        description:
          'Prices for cuts, colour and beard care at Salong Lövnäsby.'
      },
      layout: [
        {
          blockType: 'hero',
          heading: 'Prices',
          lede: 'All prices include VAT. Pensioners and students get 10% off cuts Monday to Wednesday.'
        },
        {
          blockType: 'content',
          columns: [
            {
              size: 'half',
              richText: {
                markdown:
                  "## Cuts\n\n- Women's cut, SEK 650\n- Men's cut, SEK 495\n- Children up to 12, SEK 350\n- Fringe and neckline, SEK 150\n\n## Beards and occasions\n\n- Beard trim, SEK 295\n- Cut and beard, SEK 695\n- Updo with a trial, from SEK 1,250"
              }
            },
            {
              size: 'half',
              richText: {
                markdown:
                  '## Colour\n\n- Full colour, short hair, SEK 1,150\n- Full colour, long hair, SEK 1,450\n- Highlights, from SEK 1,350\n- Balayage, from SEK 1,950\n- Toning, SEK 495\n\nColour includes wash and style. A cut at the same visit, SEK 350.'
              }
            }
          ]
        },
        {
          blockType: 'callout',
          band: 'subtle',
          showMark: false,
          heading: 'Cancellations',
          body: 'Cancel at least 24 hours before your appointment. Otherwise we charge half the price.',
          showLink: false
        }
      ]
    },
    {
      name: 'About',
      slug: 'about',
      meta: {
        title: 'About us',
        description:
          'Salong Lövnäsby has been run by Leo, Sanna and Nora since 2012.'
      },
      layout: [
        {
          blockType: 'hero',
          heading: 'About us',
          lede: "Salong Lövnäsby opened on Kardborregränd in 2012, in an old shoemaker's workshop with high ceilings and big windows onto the square."
        },
        {
          blockType: 'content',
          columns: [
            {
              size: 'two-thirds',
              richText: {
                markdown:
                  'We are three hairdressers who think a visit to the hairdresser should be something to look forward to. That is why we never book so tightly that there is no time to talk, and why the coffee is always ready.\n\nWe use fewer products than most, and only ones we would buy ourselves.'
              }
            }
          ]
        },
        {
          blockType: 'gallery',
          layout: 'collage',
          items: [
            {
              image: { lookupFilename: 'salon-about-window-street.jpg' },
              size: 'wide'
            },
            {
              image: { lookupFilename: 'salon-about-lights.jpg' },
              size: 'normal'
            },
            {
              image: { lookupFilename: 'salon-about-basins.jpg' },
              size: 'normal'
            },
            {
              image: { lookupFilename: 'salon-about-benchtop.jpg' },
              size: 'normal'
            }
          ]
        },
        {
          blockType: 'feature-cards',
          eyebrow: 'The team',
          heading: 'Who works here',
          columns: '3',
          items: [
            {
              brand: { icon: 'UserIcon' },
              title: 'Leo Berg',
              description:
                'Founded Salong Lövnäsby in 2012. Prefers short cuts and beards.'
            },
            {
              brand: { icon: 'UserIcon' },
              title: 'Sanna Lindqvist',
              description:
                'Head of colour. Does balayage and highlights, and every allergy test.'
            },
            {
              brand: { icon: 'UserIcon' },
              title: 'Nora Hassan',
              description:
                "Cuts children's hair and does updos for weddings and graduations."
            }
          ]
        }
      ]
    },
    {
      name: 'News',
      slug: 'news',
      meta: {
        title: 'News',
        description: 'The latest from Salong Lövnäsby.'
      },
      layout: [
        {
          blockType: 'hero',
          heading: 'News',
          lede: 'New hours, new services and whatever else is happening on Kardborregränd.'
        },
        { blockType: 'posts', limit: 6 }
      ]
    },
    {
      name: 'Contact',
      slug: 'contact',
      meta: {
        title: 'Contact and booking',
        description: 'Book a time at Salong Lövnäsby, by phone or here.'
      },
      layout: [
        {
          blockType: 'form',
          form: { lookupTitle: 'Contact' },
          enableIntro: true,
          introContent: {
            markdown: `## Book a time\n\nTell us what you would like done and which days suit you, and we will get back to you within one working day. In a hurry? Call ${PHONE}.`
          }
        },
        {
          blockType: 'callout',
          band: 'subtle',
          showMark: false,
          heading: 'Finding us',
          body: `${ADDRESS}. Across from the square, with parking at the back and a bus stop outside.`,
          showLink: false
        }
      ]
    },
    {
      name: privacy.title,
      slug: 'privacy',
      layout: [
        {
          blockType: 'content',
          columns: [{ size: 'full', richText: { markdown: privacy.markdown } }]
        }
      ]
    }
  ],

  posts: [
    {
      title: 'We are now open until 20 on Thursdays',
      slug: 'thursdays-until-20',
      heroImage: { lookupFilename: 'salon-news-thursdays.jpg' },
      createdAt: daysAgo(now, 9),
      content:
        'Many of you have asked for appointments after work, so from now on we are open until 20 every Thursday.\n\nEvening appointments are booked like any other, through the form or by phone.\n'
    },
    {
      title: 'Nora is back from parental leave',
      slug: 'nora-is-back',
      heroImage: { lookupFilename: 'salon-news-nora-back.jpg' },
      createdAt: daysAgo(now, 38),
      content:
        "After a year at home, Nora is back at Salong Lövnäsby. As before, she looks after the children's cuts, and she is already booking updos for the spring weddings.\n"
    },
    {
      title: 'A new colour range without ammonia',
      slug: 'new-colour-range',
      heroImage: { lookupFilename: 'salon-news-colour-range.jpg' },
      createdAt: daysAgo(now, 71),
      content:
        'We have switched to a colour range without ammonia, which is kinder to the scalp and smells less.\n\nThe result lasts just as long. If you have had colour with us before, we do a new strand test the first time with the new range.\n'
    },
    {
      title: 'Gift cards are now available',
      slug: 'gift-cards',
      heroImage: { lookupFilename: 'salon-news-giftcard.jpg' },
      createdAt: daysAgo(now, 112),
      content:
        'Gift cards are available at Salong Lövnäsby, for any amount or for a particular treatment. They are valid for one year.\n'
    }
  ],

  navigation: [
    pageLink('home'),
    pageLink('services'),
    pageLink('prices'),
    pageLink('about'),
    pageLink('news'),
    pageLink('contact')
  ],

  siteSettings: {
    ...starter.siteSettings,
    general: {
      ...starter.siteSettings?.general,
      appName: APP_NAME,
      landingPage: { lookupSlug: 'home' },
      icon: showcaseIcon('showcase-salon'),
      // One theme, the salon's own: no selector, and no theme cookie to declare
      themes: [],
      customThemes: [{ lookupSlug: 'salon' }],
      // The starter's `system` stays: the privacy page tells visitors they
      // can switch between light and dark, and the theme passes in both
      defaultTheme: 'salon'
    },
    footer: {
      enabled: true,
      variant: 'expanded',
      linkSource: 'navigation',
      tagline: `Hairdressers since 2012. ${ADDRESS}.`,
      contact: [
        { platform: 'email', email: EMAIL, withLabel: true, label: EMAIL },
        { platform: 'phone', phone: PHONE, withLabel: true, label: PHONE }
      ],
      showCopyright: true,
      copyright: '© {year} Salong Lövnäsby',
      showVersion: false
    },
    forms: { retentionDays: 365 },
    legal: { privacyPage: { lookupSlug: 'privacy' } }
  }
});
