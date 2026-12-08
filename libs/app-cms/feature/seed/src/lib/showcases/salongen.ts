import { renderLegalTemplate } from '@codeware/app-cms/util/content-templates';
import type {
  NavigationItemDefinition,
  SiteDefinition
} from '@codeware/shared/util/seed';

import { buildStarterDefinition } from '../starters/build-starter-definition';
import type { StarterPrivacyFacts } from '../starters/starter-types';

import { salongenHeroIllustration, salongenIconSvg } from './salongen-art';

/**
 * `salongen.cdwr.io`: a hair salon in a Swedish town, as a customer would
 * finish the `business` starter in its first month.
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
 * **No photographs.** The bundled stock images do not fit a salon, so the
 * site is drawn (`salongen-art.ts`) until photos are licensed.
 *
 * **Relative post dates.** A function of the time it is built, so each read
 * of the registry entry dates the posts some days before that moment and a
 * site reset in the night still reads as recent. A post's date is written
 * when it is created and never compared after.
 */

const APP_NAME = 'Salongen';
// A mailbox someone reads: the salon is fictional, its visitors are not
const EMAIL = 'showcase@cdwr.io';
// The 070-1740 6xx series is reserved for fiction by PTS
const PHONE = '070-174 06 52';
const ADDRESS = 'Storgatan 14, 641 30 Ekeby';

// What the cms does for every tenant it serves, as for kajstroberg.se: form
// mail through SendGrid and error reports to Sentry in the EU. Statistics
// depend on how the showcase is provisioned, which states none yet
const privacyFacts: StarterPrivacyFacts = {
  tourSignups: false,
  tourRetentionDays: 365,
  formsRetentionDays: 365,
  humanCheck: false,
  sendgrid: true,
  errorMonitoring: true,
  errorMonitoringEu: true,
  analytics: false
};

const starter = buildStarterDefinition({
  purpose: 'business',
  theme: 'lingon',
  appName: APP_NAME,
  email: EMAIL,
  locale: 'sv',
  pages: ['about', 'news', 'contact', 'privacy'],
  privacy: privacyFacts
});

/** An ISO date the given number of days before `now` */
const daysAgo = (now: Date, days: number): string =>
  new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

const pageLink = (lookupSlug: string): NavigationItemDefinition => ({
  reference: { relationTo: 'pages', lookupSlug }
});

const bookAction = {
  link: {
    type: 'custom' as const,
    url: '/kontakt',
    label: 'Boka tid',
    newTab: false
  },
  emphasis: 'primary' as const
};

const privacy = renderLegalTemplate('privacy', 'sv', {
  ...privacyFacts,
  published: true,
  forms: true,
  tenantName: APP_NAME,
  contactEmail: EMAIL,
  themeSwitch: false
});

export const salongen = (now: Date = new Date()): SiteDefinition => ({
  ...starter,
  name: 'showcase:salongen',
  description: 'Frisörsalong i Ekeby: klippning, färg och skäggvård',

  customThemes: [
    {
      name: 'Salongen',
      slug: 'salongen',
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
      title: 'Omdömen',
      layout: [
        {
          blockType: 'content',
          band: 'subtle',
          columns: [
            {
              size: 'full',
              richText: { markdown: '## Det säger våra kunder' }
            },
            {
              size: 'one-third',
              richText: {
                markdown:
                  '> Första gången på länge som jag gick därifrån med exakt den frisyr jag bad om.\n\n**Maria**, kund sedan 2021'
              }
            },
            {
              size: 'one-third',
              richText: {
                markdown:
                  '> Lugnt, varmt och inga konstigheter. Leo tar sig tid att lyssna innan saxen kommer fram.\n\n**Johan**, kund sedan 2019'
              }
            },
            {
              size: 'one-third',
              richText: {
                markdown:
                  '> Jag har färgat håret här i fem år och har aldrig ångrat mig en enda gång.\n\n**Aisha**, kund sedan 2020'
              }
            }
          ]
        }
      ]
    }
  ],

  forms: [
    {
      title: 'Kontakt',
      fields: [
        {
          blockType: 'text',
          name: 'name',
          label: 'Namn',
          required: true,
          width: 6
        },
        {
          blockType: 'email',
          name: 'email',
          label: 'E-post',
          required: true,
          width: 3
        },
        {
          blockType: 'text',
          name: 'phone',
          label: 'Telefon',
          width: 3
        },
        {
          blockType: 'textarea',
          name: 'message',
          label: 'Meddelande',
          placeholder: 'Vilken behandling, och vilka dagar passar dig?',
          required: true,
          width: 6
        }
      ],
      submitLabel: 'Skicka',
      confirmation:
        'Tack! Vi ringer eller mejlar inom en arbetsdag och bekräftar en tid.',
      subject: 'Bokningsförfrågan från {{email}}',
      emailTo: EMAIL
    }
  ],

  pages: [
    {
      name: 'Hem',
      slug: 'hem',
      meta: {
        title: 'Salongen i Ekeby: klippning, färg och skäggvård',
        description:
          'Frisörsalong mitt i Ekeby. Klippning, färg och skäggvård för alla åldrar, med tid för samtalet först.'
      },
      layout: [
        {
          blockType: 'hero',
          badge: 'Frisör i Ekeby sedan 2012',
          heading: 'Klippt för hur du lever',
          lede: 'Klippning, färg och skäggvård mitt i Ekeby. Vi börjar alltid med att lyssna, och du går härifrån med en frisyr du klarar själv hemma.',
          illustration: salongenHeroIllustration,
          actions: [
            bookAction,
            {
              link: {
                type: 'custom',
                url: '/priser',
                label: 'Se priser',
                newTab: false
              },
              emphasis: 'secondary'
            }
          ]
        },
        {
          blockType: 'feature-cards',
          eyebrow: 'Tjänster',
          band: 'subtle',
          heading: 'Det vi gör bäst',
          intro:
            'Allt utförs av utbildade frisörer, med produkter vi själva använder.',
          columns: '3',
          items: [
            {
              brand: { icon: 'ScissorsIcon' },
              title: 'Klippning',
              description:
                'Dam, herr och barn. Tvätt, klippning och styling, och tips om hur du håller formen.'
            },
            {
              brand: { icon: 'SwatchIcon' },
              title: 'Färg och slingor',
              description:
                'Helfärg, slingor och toning. Vi gör ett hårtest först, så du vet vad du får.'
            },
            {
              brand: { icon: 'SparklesIcon' },
              title: 'Skägg och fest',
              description:
                'Skäggtrimning med varm handduk, och uppsättningar till bröllop och fest.'
            }
          ]
        },
        {
          blockType: 'callout',
          showMark: false,
          heading: 'Öppettider',
          body: 'Måndag till fredag 9–18, torsdagar till 20. Lördag 10–15. Söndag stängt. Drop-in när stolen är ledig, annars bokar du via formuläret eller på telefon.',
          showLink: true,
          link: {
            type: 'custom',
            url: '/kontakt',
            label: 'Boka tid',
            newTab: false
          }
        },
        {
          blockType: 'reusable-content',
          reusableContent: { lookupTitle: 'Omdömen' }
        }
      ]
    },
    {
      name: 'Tjänster',
      slug: 'tjanster',
      meta: {
        title: 'Tjänster',
        description:
          'Klippning, färg, skäggvård och uppsättningar hos Salongen i Ekeby.'
      },
      layout: [
        {
          blockType: 'hero',
          heading: 'Tjänster',
          lede: 'Varje besök börjar med ett samtal om vad du vill ha och hur du lever med håret till vardags.'
        },
        {
          blockType: 'feature-section',
          eyebrow: 'Klippning',
          heading: 'En frisyr som håller till nästa gång',
          intro:
            'Vi klipper efter hårets fall och hur du sköter det hemma, inte efter dagens trend.',
          subFeatures: [
            {
              title: 'Dam och herr',
              body: 'Tvätt, klippning och styling. Ungefär 45 minuter.'
            },
            {
              title: 'Barn upp till 12 år',
              body: 'Utan brådska, och gärna med en förälder i stolen bredvid.'
            },
            {
              title: 'Lugg och kontur',
              body: 'En snabb putsning mellan klippningarna, utan att boka.'
            }
          ]
        },
        {
          blockType: 'feature-section',
          band: 'subtle',
          eyebrow: 'Färg',
          heading: 'Färg som passar dig',
          intro:
            'Vi gör ett hårtest och ett allergitest två dygn före första färgningen.',
          subFeatures: [
            {
              title: 'Helfärg',
              body: 'En jämn ton från rot till topp, eller samma färg som förra gången.'
            },
            {
              title: 'Slingor och balayage',
              body: 'Ljusare partier som växer ut mjukt.'
            },
            {
              title: 'Toning',
              body: 'Fräschar upp en färg som har bleknat, på en halvtimme.'
            }
          ]
        },
        {
          blockType: 'feature-section',
          eyebrow: 'Skägg och fest',
          heading: 'För vardag och stora dagar',
          subFeatures: [
            {
              title: 'Skäggvård',
              body: 'Trimning, kontur och varm handduk.'
            },
            {
              title: 'Uppsättning',
              body: 'Till bröllop, student och fest. Provuppsättning ingår.'
            }
          ]
        },
        {
          blockType: 'reusable-content',
          reusableContent: { lookupTitle: 'Omdömen' }
        }
      ]
    },
    {
      name: 'Priser',
      slug: 'priser',
      meta: {
        title: 'Priser',
        description: 'Priser för klippning, färg och skäggvård hos Salongen.'
      },
      layout: [
        {
          blockType: 'hero',
          heading: 'Priser',
          lede: 'Alla priser är inklusive moms. Pensionärer och studenter får 10 % rabatt på klippning måndag till onsdag.'
        },
        {
          blockType: 'content',
          columns: [
            {
              size: 'half',
              richText: {
                markdown:
                  '## Klippning\n\n- Klippning dam, 650 kr\n- Klippning herr, 495 kr\n- Klippning barn upp till 12 år, 350 kr\n- Lugg och kontur, 150 kr\n\n## Skägg och fest\n\n- Skäggtrimning, 295 kr\n- Klippning och skägg, 695 kr\n- Uppsättning med provuppsättning, från 1 250 kr'
              }
            },
            {
              size: 'half',
              richText: {
                markdown:
                  '## Färg\n\n- Helfärg kort hår, 1 150 kr\n- Helfärg långt hår, 1 450 kr\n- Slingor, från 1 350 kr\n- Balayage, från 1 950 kr\n- Toning, 495 kr\n\nFärg inkluderar tvätt och styling. Klippning samtidigt, 350 kr.'
              }
            }
          ]
        },
        {
          blockType: 'callout',
          band: 'subtle',
          showMark: false,
          heading: 'Avbokning',
          body: 'Avboka senast 24 timmar före din tid. Annars debiterar vi halva priset.',
          showLink: false
        }
      ]
    },
    {
      name: 'Om oss',
      slug: 'om-oss',
      meta: {
        title: 'Om oss',
        description: 'Salongen drivs av Leo, Sanna och Nora sedan 2012.'
      },
      layout: [
        {
          blockType: 'hero',
          heading: 'Om oss',
          lede: 'Salongen öppnade på Storgatan 2012, i en gammal skomakarverkstad med högt i tak och stora fönster mot torget.'
        },
        {
          blockType: 'content',
          columns: [
            {
              size: 'two-thirds',
              richText: {
                markdown:
                  'Vi är tre frisörer som tycker att ett besök hos frisören ska vara en stund att se fram emot. Därför bokar vi aldrig tätare än att det finns tid för samtalet, och därför har kaffet alltid hunnit bli klart.\n\nVi använder färre produkter än de flesta, och bara sådana vi själva skulle köpa.'
              }
            }
          ]
        },
        {
          blockType: 'feature-cards',
          eyebrow: 'Teamet',
          heading: 'Vi som jobbar här',
          columns: '3',
          items: [
            {
              brand: { icon: 'UserIcon' },
              title: 'Leo Berg',
              description:
                'Grundade Salongen 2012. Klipper helst korta frisyrer och skägg.'
            },
            {
              brand: { icon: 'UserIcon' },
              title: 'Sanna Lindqvist',
              description:
                'Färgansvarig. Gör balayage och slingor, och alla allergitester.'
            },
            {
              brand: { icon: 'UserIcon' },
              title: 'Nora Hassan',
              description:
                'Klipper barn och gör uppsättningar till bröllop och student.'
            }
          ]
        }
      ]
    },
    {
      name: 'Nyheter',
      slug: 'nyheter',
      meta: {
        title: 'Nyheter',
        description: 'Nytt från Salongen i Ekeby.'
      },
      layout: [
        {
          blockType: 'hero',
          heading: 'Nyheter',
          lede: 'Nya tider, nya tjänster och annat som händer på Storgatan.'
        },
        { blockType: 'posts', limit: 6 }
      ]
    },
    {
      name: 'Kontakt',
      slug: 'kontakt',
      meta: {
        title: 'Kontakt och bokning',
        description: 'Boka tid hos Salongen i Ekeby, på telefon eller här.'
      },
      layout: [
        {
          blockType: 'form',
          form: { lookupTitle: 'Kontakt' },
          enableIntro: true,
          introContent: {
            markdown: `## Boka tid\n\nSkriv vad du vill göra och vilka dagar som passar, så hör vi av oss inom en arbetsdag. Bråttom? Ring ${PHONE}.`
          }
        },
        {
          blockType: 'callout',
          band: 'subtle',
          showMark: false,
          heading: 'Hitta hit',
          body: `${ADDRESS}. Mitt emot torget, med parkering på baksidan och busshållplats utanför.`,
          showLink: false
        }
      ]
    },
    {
      name: privacy.title,
      slug: 'integritet',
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
      title: 'Nu har vi öppet till 20 på torsdagar',
      slug: 'torsdagar-till-20',
      createdAt: daysAgo(now, 9),
      content:
        'Många av er har frågat efter tider efter jobbet, så från och med nu har vi öppet till 20 varje torsdag.\n\nKvällstiderna går att boka som vanliga tider, via formuläret eller på telefon.\n'
    },
    {
      title: 'Nora är tillbaka från föräldraledigheten',
      slug: 'nora-ar-tillbaka',
      createdAt: daysAgo(now, 38),
      content:
        'Efter ett år hemma är Nora tillbaka i salongen. Hon tar som förut hand om barnklippningarna, och bokar redan uppsättningar inför vårens bröllop.\n'
    },
    {
      title: 'Ny färgserie utan ammoniak',
      slug: 'ny-fargserie',
      createdAt: daysAgo(now, 71),
      content:
        'Vi har bytt till en färgserie utan ammoniak, som är snällare mot hårbotten och luktar mindre.\n\nResultatet håller lika länge. Har du färgat hos oss förut gör vi ett nytt hårtest första gången med den nya serien.\n'
    },
    {
      title: 'Presentkort finns nu i salongen',
      slug: 'presentkort',
      createdAt: daysAgo(now, 112),
      content:
        'Presentkort finns att köpa i salongen, på valfritt belopp eller på en viss behandling. De gäller i ett år.\n'
    }
  ],

  navigation: [
    pageLink('hem'),
    pageLink('tjanster'),
    pageLink('priser'),
    pageLink('om-oss'),
    pageLink('nyheter'),
    pageLink('kontakt')
  ],

  siteSettings: {
    ...starter.siteSettings,
    general: {
      ...starter.siteSettings?.general,
      appName: APP_NAME,
      landingPage: { lookupSlug: 'hem' },
      icon: { source: 'svg', svgCode: salongenIconSvg },
      // One theme, the salon's own: no selector, and no theme cookie to declare
      themes: [],
      customThemes: [{ lookupSlug: 'salongen' }],
      // The starter's `system` stays: the privacy page tells visitors they
      // can switch between light and dark, and the theme passes in both
      defaultTheme: 'salongen'
    },
    footer: {
      enabled: true,
      variant: 'expanded',
      linkSource: 'navigation',
      tagline: `Frisör mitt i Ekeby. ${ADDRESS}.`,
      contact: [
        { platform: 'email', email: EMAIL, withLabel: true, label: EMAIL },
        { platform: 'phone', phone: PHONE, withLabel: true, label: PHONE }
      ],
      showCopyright: true,
      copyright: '© {year} Salongen i Ekeby',
      showVersion: false
    },
    forms: { retentionDays: 365 },
    legal: { privacyPage: { lookupSlug: 'integritet' } }
  }
});
