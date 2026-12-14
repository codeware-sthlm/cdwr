import { renderLegalTemplate } from '@codeware/app-cms/util/content-templates';
import type {
  BundledMediaFile,
  MediaDefinition,
  NavigationItemDefinition,
  PageDefinition,
  PostDefinition,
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
 * `samfalligheten.cdwr.io`: a property owners' association for a group of
 * houses outside a Swedish town, as the `association` starter grows into a
 * finished site. In Swedish, like the association itself.
 *
 * **Two areas.** The notices and the contact details are public. The minutes,
 * the rules, the annual meeting and the documents are `visibility: 'members'`,
 * which a signed-in member of the tenant reads. There is no site gate: it
 * would close the public pages too.
 *
 * **Fictional.** The association, the street, the board and every number are
 * made up. The one address is the showcase inbox, and the phone numbers are from the
 * series PTS keeps for fiction.
 *
 * **Generated photographs.** The association's own images are generated and
 * ship with the seed: the hero, the About page's row and six of the notices.
 *
 * **Two file areas.** The public `handlingar` page lists the association's
 * documents, and the members page `dokument` the board's. Both are PDFs that
 * `pnpm cdwr media generate-documents` renders from text in the repo.
 *
 * **Relative post dates.** A function of the time it is built, so each read
 * of the registry entry dates the posts some days before that moment. A
 * post's date is written when it is created and never compared after.
 */

const APP_NAME = 'Samfälligheten';
const ASSOCIATION = 'Ljungtäppans samfällighetsförening';
// A mailbox someone reads: the association is fictional, its visitors are not
const EMAIL = 'showcase@cdwr.io';
// The 070-1740 6xx series is reserved for fiction by PTS
const PHONE = '+46 70-174 06 61';
const ADDRESS = 'Ljungtäppevägen 3, Ljungtäppan';

const starter = buildStarterDefinition({
  purpose: 'association',
  theme: 'granite',
  appName: APP_NAME,
  email: EMAIL,
  locale: 'sv',
  pages: ['about', 'news', 'contact', 'privacy'],
  privacy: privacyFacts
});

const privacy = renderLegalTemplate('privacy', 'sv', {
  ...privacyFacts,
  published: true,
  forms: true,
  tenantName: ASSOCIATION,
  contactEmail: EMAIL,
  themeSwitch: false,
  memberSignIn: true
});

/** A members-only page with a hero and a column of text */
const membersPage = (
  page: Pick<PageDefinition, 'name' | 'slug'> & {
    description: string;
    lede: string;
    markdown: string;
    /** Blocks after the text */
    more?: PageDefinition['layout'];
  }
): PageDefinition => ({
  name: page.name,
  slug: page.slug,
  visibility: 'members',
  meta: { title: page.name, description: page.description },
  layout: [
    {
      blockType: 'hero',
      badge: 'För medlemmar i föreningen',
      heading: page.name,
      lede: page.lede
    },
    {
      blockType: 'content',
      columns: [{ size: 'two-thirds', richText: { markdown: page.markdown } }]
    },
    ...(page.more ?? [])
  ]
});

type PostFields = Pick<PostDefinition, 'title' | 'slug' | 'content'> & {
  description: string;
  /** The filename of the notice's image in `media` */
  image?: string;
};

const post = (
  category: 'anslag' | 'protokoll',
  fields: PostFields,
  createdAt: string
): PostDefinition => ({
  title: fields.title,
  slug: fields.slug,
  createdAt,
  ...(fields.image ? { heroImage: { lookupFilename: fields.image } } : {}),
  categories: [{ lookupSlug: category }],
  meta: { title: fields.title, description: fields.description },
  content: fields.content
});

const notice = (fields: PostFields, createdAt: string): PostDefinition =>
  post('anslag', fields, createdAt);

/** Minutes are for the members only */
const minutes = (fields: PostFields, createdAt: string): PostDefinition => ({
  ...post('protokoll', fields, createdAt),
  visibility: 'members'
});

type FileArea = 'handlingar' | 'styrelsens-dokument';

/**
 * A document in one of the file areas, which picks it by its tag.
 *
 * Only the public ones are `external`: an external file downloads by its URL
 * for anyone, whatever page lists it. The board's files are read by a
 * signed-in member, whose session the media access lets through.
 */
const fileAreaDocument = (
  filename: BundledMediaFile,
  title: string,
  area: FileArea
): MediaDefinition => ({
  filename,
  alt: title,
  tags: [{ lookupSlug: area }],
  ...(area === 'handlingar' ? { external: true } : {})
});

// The titles and order of the text in tools/cdwr's showcase-documents
const documents: Array<MediaDefinition> = [
  fileAreaDocument('assoc-doc-stadgar.pdf', 'Stadgar', 'handlingar'),
  fileAreaDocument(
    'assoc-doc-ordningsregler.pdf',
    'Ordningsregler',
    'handlingar'
  ),
  fileAreaDocument(
    'assoc-doc-kallelse-arsstamma.pdf',
    'Kallelse till årsstämma',
    'handlingar'
  ),
  fileAreaDocument(
    'assoc-doc-verksamhetsberattelse.pdf',
    'Verksamhetsberättelse',
    'handlingar'
  ),
  fileAreaDocument(
    'assoc-doc-budget-arsavgift.pdf',
    'Budget och årsavgift',
    'handlingar'
  ),
  fileAreaDocument(
    'assoc-doc-nya-agare.pdf',
    'Bra att veta för nya ägare',
    'handlingar'
  ),
  fileAreaDocument(
    'assoc-doc-arbetsmote.pdf',
    'Anteckningar från arbetsmötet',
    'styrelsens-dokument'
  ),
  fileAreaDocument(
    'assoc-doc-underhallsplan.pdf',
    'Underhållsplan, utkast från styrelsen',
    'styrelsens-dokument'
  ),
  fileAreaDocument(
    'assoc-doc-arshjul.pdf',
    'Styrelsens årshjul',
    'styrelsens-dokument'
  ),
  fileAreaDocument(
    'assoc-doc-kontaktlista.pdf',
    'Kontaktlista för styrelsen',
    'styrelsens-dokument'
  ),
  fileAreaDocument(
    'assoc-doc-kassarapport.pdf',
    'Kassarapport',
    'styrelsens-dokument'
  )
];

const media: Array<MediaDefinition> = [
  ...documents,
  bundledPhoto(
    'assoc-home-hero-gravelroad.jpg',
    'En grusväg mellan trähus med trädgårdar och lyktstolpar längs ena sidan'
  ),
  bundledPhoto(
    'assoc-about-roads.jpg',
    'En smal asfalterad gångväg mellan häckar och staket'
  ),
  bundledPhoto(
    'assoc-about-playground.jpg',
    'En lekplats med gungställning och sandlåda på en gräsmatta'
  ),
  bundledPhoto(
    'assoc-about-lighting.jpg',
    'Tända gatlyktor längs en villaväg en klar kväll'
  ),
  bundledPhoto(
    'assoc-about-water.jpg',
    'Ett grönt vattenskåp och ett gjutjärnslock i en gruskant'
  ),
  bundledPhoto(
    'assoc-notice-playground.jpg',
    'En kratta, en skottkärra och en kvast mot lekplatsens staket'
  ),
  bundledPhoto(
    'assoc-notice-watervalve.jpg',
    'En öppen ventilbrunn i grusvägen med en skiftnyckel och orange koner'
  ),
  bundledPhoto(
    'assoc-notice-bins.jpg',
    'En rad gröna sopkärl vid vägkanten en tidig morgon'
  ),
  bundledPhoto(
    'assoc-notice-pathlights.jpg',
    'En ny låg lyktstolpe vid en gångväg mellan trädgårdar'
  ),
  bundledPhoto(
    'assoc-notice-snowplough.jpg',
    'En villaväg som delvis plogats en solig vinterdag'
  ),
  bundledPhoto(
    'assoc-notice-guestparking.jpg',
    'En tom parkering med nymålade vita linjer och en målarrulle på marken'
  )
];

export const samfalligheten = (now: Date = new Date()): SiteDefinition => ({
  ...starter,
  name: 'showcase:samfalligheten',
  description: `${ASSOCIATION}: anslag och kontakt, och ett medlemsområde med protokoll och stadgar`,

  media,

  customThemes: [
    {
      name: APP_NAME,
      slug: 'samfalligheten',
      // Teal on warm stone, as its cdwr.io card: calm and light, where the
      // starter's granite put near-black on every button and band
      recipe: {
        baseFamily: 'stone',
        brandFamily: 'teal',
        surface: 'flat',
        radius: '0.5rem',
        linkShade: { light: '700', dark: '400' },
        primarySource: 'brand',
        linkSource: 'brand',
        chartSource: 'brand',
        fontBody: 'inter',
        fontHeading: 'inter'
      }
    }
  ],

  categories: [
    { name: 'Anslag', slug: 'anslag' },
    { name: 'Protokoll', slug: 'protokoll' }
  ],

  // One per file area, which picks its documents by tag
  tags: [
    { name: 'Handlingar', slug: 'handlingar' },
    { name: 'Styrelsens dokument', slug: 'styrelsens-dokument' }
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
          label: 'E-postadress',
          required: true,
          width: 3
        },
        {
          blockType: 'text',
          name: 'house',
          label: 'Fastighet',
          placeholder: 'Till exempel Ljungtäppevägen 12',
          width: 3
        },
        {
          blockType: 'textarea',
          name: 'message',
          label: 'Meddelande',
          placeholder: 'Vad gäller det, och vad vill du att styrelsen gör?',
          required: true,
          width: 6
        }
      ],
      submitLabel: 'Skicka',
      confirmation:
        'Tack för ditt meddelande! Styrelsen läser det vid nästa möte och svarar dig så snart den kan.',
      subject: 'Meddelande till styrelsen från {{email}}',
      emailTo: EMAIL
    }
  ],

  pages: [
    {
      name: 'Hem',
      slug: 'home',
      meta: {
        title: `${ASSOCIATION}: anslag och kontakt`,
        description:
          'Här hittar du föreningens anslag, styrelsens kontaktuppgifter och, som medlem, protokoll och stadgar.'
      },
      layout: [
        {
          blockType: 'hero',
          badge: 'För fastighetsägarna i Ljungtäppan',
          heading: ASSOCIATION,
          lede: 'Vi förvaltar vägarna, lekplatsen, belysningen och vattnet som husen i Ljungtäppan delar. Här finns föreningens anslag och styrelsens kontaktuppgifter. Som medlem loggar du in för att läsa protokoll och stadgar.',
          media: { lookupFilename: 'assoc-home-hero-gravelroad.jpg' },
          actions: [
            {
              link: {
                type: 'custom',
                url: '/news',
                label: 'Läs anslagen',
                newTab: false
              },
              emphasis: 'primary'
            },
            {
              link: {
                type: 'custom',
                url: '/contact',
                label: 'Kontakta styrelsen',
                newTab: false
              },
              emphasis: 'secondary'
            }
          ]
        },
        {
          blockType: 'callout',
          showMark: false,
          heading: 'Nästa styrelsemöte',
          body: 'Styrelsen sammanträder första tisdagen i varje månad klockan 19.00 i föreningslokalen på Ljungtäppevägen 3. Vill du ta upp en fråga? Skriv till styrelsen senast en vecka före mötet.',
          showLink: true,
          link: {
            type: 'custom',
            url: '/contact',
            label: 'Skriv till styrelsen',
            newTab: false
          }
        },
        {
          blockType: 'callout',
          band: 'subtle',
          showMark: false,
          heading: 'Sitter du i styrelsen?',
          body: 'Styrelsens egna dokument, som anteckningarna från arbetsmötena, underhållsplanen och kassarapporten, finns i medlemsområdet. Logga in med ditt konto så hittar du dem under Styrelsens dokument.',
          showLink: true,
          link: {
            type: 'custom',
            url: '/login?from=/dokument',
            label: 'Logga in',
            newTab: false
          }
        },
        {
          blockType: 'content',
          columns: [
            {
              size: 'full',
              richText: {
                markdown:
                  '## Senaste anslagen\n\nDet som just nu gäller i området.'
              }
            }
          ]
        },
        {
          blockType: 'posts',
          limit: 4,
          categories: [{ lookupSlug: 'anslag' }]
        }
      ]
    },
    {
      name: 'Om föreningen',
      slug: 'about',
      meta: {
        title: 'Om föreningen',
        description:
          'Ljungtäppans samfällighetsförening förvaltar vägar, lekplats, belysning och vatten åt 46 fastigheter.'
      },
      layout: [
        {
          blockType: 'hero',
          heading: 'Om föreningen',
          lede: 'En förening som ägarna till de 46 husen i Ljungtäppan driver tillsammans.'
        },
        {
          blockType: 'content',
          columns: [
            {
              size: 'two-thirds',
              richText: {
                markdown:
                  'Ljungtäppans samfällighetsförening bildades när området byggdes. Varje fastighet har en andel i det som föreningen förvaltar: de gemensamma vägarna, gångvägen till bussen, lekplatsen, gästparkeringen, belysningen och vattenledningarna.\n\nFöreningen finansieras av en årsavgift. Avgiften bestäms på årsstämman, och styrelsen använder den till drift, snöröjning och underhåll.\n\nStyrelsen väljs av medlemmarna på årsstämman och arbetar ideellt. Medlemmarna kan läsa protokoll, stadgar och ordningsregler i medlemsområdet efter inloggning.'
              }
            }
          ]
        },
        {
          blockType: 'gallery',
          layout: 'row',
          items: [
            {
              image: { lookupFilename: 'assoc-about-roads.jpg' },
              caption: 'Vägar och gångvägar'
            },
            {
              image: { lookupFilename: 'assoc-about-playground.jpg' },
              caption: 'Lekplatsen'
            },
            {
              image: { lookupFilename: 'assoc-about-lighting.jpg' },
              caption: 'Belysningen'
            },
            {
              image: { lookupFilename: 'assoc-about-water.jpg' },
              caption: 'Vattenledningen'
            }
          ]
        },
        {
          blockType: 'feature-cards',
          eyebrow: 'Det vi förvaltar',
          band: 'subtle',
          heading: 'Det som är gemensamt',
          columns: '3',
          items: [
            {
              brand: { icon: 'MapIcon' },
              title: 'Vägar och gångvägar',
              description:
                'Vi plogar och sandar vägarna på vintern och lagar hål och diken på sommaren.'
            },
            {
              brand: { icon: 'LightBulbIcon' },
              title: 'Belysning och vatten',
              description:
                'Gatlyktorna och den gemensamma vattenledningen sköts av föreningen.'
            },
            {
              brand: { icon: 'UserGroupIcon' },
              title: 'Lekplats och föreningslokal',
              description:
                'Lekplatsen och lokalen på Ljungtäppevägen 3 får användas av alla medlemmar.'
            }
          ]
        }
      ]
    },
    {
      name: 'Styrelsen',
      slug: 'styrelsen',
      meta: {
        title: 'Styrelsen',
        description:
          'Föreningens styrelse: ordförande, vice ordförande, kassör, sekreterare, en ledamot och en suppleant.'
      },
      layout: [
        {
          blockType: 'hero',
          heading: 'Styrelsen',
          lede: 'Fem ägare i området och en suppleant, som väljs av medlemmarna på årsstämman. Alla är ideellt engagerade.'
        },
        {
          blockType: 'feature-cards',
          heading: 'Ledamöter',
          columns: '3',
          items: [
            {
              brand: { icon: 'UserIcon' },
              title: 'Margareta Åkesson, ordförande',
              description:
                'Ljungtäppevägen 5. Leder mötena och är föreningens kontakt mot kommunen.'
            },
            {
              brand: { icon: 'UserIcon' },
              title: 'Tomas Wikström, vice ordförande',
              description:
                'Ljungtäppevägen 18. Ansvarar för vägar, snöröjning och underhåll.'
            },
            {
              brand: { icon: 'UserIcon' },
              title: 'Elin Sandberg, kassör',
              description:
                'Ljungtäppevägen 22. Sköter avgifterna, räkningarna och bokslutet.'
            },
            {
              brand: { icon: 'UserIcon' },
              title: 'Jonas Lindgren, sekreterare',
              description:
                'Ljungtäppestigen 4. För protokoll och skickar ut kallelser och anslag.'
            },
            {
              brand: { icon: 'UserIcon' },
              title: 'Farida Karimi, ledamot',
              description:
                'Ljungtäppestigen 9. Ansvarar för lekplatsen och föreningslokalen.'
            }
          ]
        },
        {
          blockType: 'feature-cards',
          heading: 'Suppleant',
          columns: '3',
          items: [
            {
              brand: { icon: 'UserIcon' },
              title: 'Gunnar Holm, suppleant',
              description:
                'Ljungtäppestigen 15. Går in när en ordinarie ledamot är förhindrad.'
            }
          ]
        },
        {
          blockType: 'callout',
          band: 'subtle',
          showMark: false,
          heading: 'Så når du styrelsen',
          body: `Skriv till ${EMAIL} eller ring ordföranden på ${PHONE}. Du kan också använda formuläret på kontaktsidan.`,
          showLink: true,
          link: {
            type: 'custom',
            url: '/contact',
            label: 'Till kontaktsidan',
            newTab: false
          }
        }
      ]
    },
    {
      name: 'Anslag',
      slug: 'news',
      meta: {
        title: 'Anslag',
        description:
          'Föreningens anslag: städdagar, avstängt vatten, sophämtning och annat som gäller i området.'
      },
      layout: [
        {
          blockType: 'hero',
          heading: 'Anslag',
          lede: 'Det som styrelsen vill att alla i området ska veta.'
        },
        {
          blockType: 'posts',
          limit: 12,
          categories: [{ lookupSlug: 'anslag' }]
        }
      ]
    },
    {
      name: 'Handlingar',
      slug: 'handlingar',
      meta: {
        title: 'Handlingar',
        description:
          'Föreningens stadgar, ordningsregler, kallelse, verksamhetsberättelse, budget och en guide för nya ägare att ladda ner.'
      },
      layout: [
        {
          blockType: 'hero',
          heading: 'Handlingar',
          lede: 'Föreningens öppna handlingar att ladda ner: stadgarna och reglerna, papperen till årsstämman och det som är bra att veta när du flyttar hit.'
        },
        { blockType: 'file-area', tags: [{ lookupSlug: 'handlingar' }] }
      ]
    },
    {
      name: 'Kontakt',
      slug: 'contact',
      meta: {
        title: 'Kontakt',
        description:
          'Kontakta styrelsen i Ljungtäppans samfällighetsförening via e-post, telefon eller formuläret.'
      },
      layout: [
        {
          blockType: 'form',
          form: { lookupTitle: 'Kontakt' },
          enableIntro: true,
          introContent: {
            markdown: `## Kontakta styrelsen\n\nSkriv vad saken gäller och vilken fastighet du bor på, så läser styrelsen meddelandet vid nästa möte. Gäller det något akut, till exempel en vattenläcka, ringer du ordföranden på ${PHONE}.`
          }
        },
        {
          blockType: 'callout',
          band: 'subtle',
          showMark: false,
          heading: 'Föreningslokalen',
          body: `${ADDRESS}. Alla medlemmar kan boka lokalen genom att skriva till ${EMAIL}.`,
          showLink: false
        }
      ]
    },
    {
      name: privacy.title,
      slug: 'privacy',
      meta: {
        title: privacy.title,
        description:
          'Så behandlar föreningen de personuppgifter som du lämnar på webbplatsen.'
      },
      layout: [
        {
          blockType: 'content',
          columns: [{ size: 'full', richText: { markdown: privacy.markdown } }]
        }
      ]
    },

    membersPage({
      name: 'Protokoll',
      slug: 'protokoll',
      description: 'Styrelsens och årsstämmans protokoll, senaste överst.',
      lede: 'Protokollen från styrelsemötena och årsstämman, med det senaste överst.',
      markdown:
        'Protokollen är till för medlemmarna och visas bara när du är inloggad.',
      more: [
        {
          blockType: 'posts',
          limit: 12,
          categories: [{ lookupSlug: 'protokoll' }]
        }
      ]
    }),
    membersPage({
      name: 'Stadgar och ordningsregler',
      slug: 'stadgar',
      description:
        'Föreningens stadgar och de ordningsregler som gäller i området.',
      lede: 'Det som gäller för alla som äger en fastighet i Ljungtäppan.',
      markdown: `## Stadgar\n\nStadgarna fastställer föreningens ändamål, vem som är medlem och hur avgiften beräknas. Varje fastighet har en röst på årsstämman. Stadgarna ändras genom beslut på två årsstämmor i följd.\n\n## Ordningsregler\n\n- Fordon får köras högst 20 kilometer i timmen på de gemensamma vägarna.\n- Gästparkeringen är till för besökare. Ett fordon får stå där i högst tre dygn.\n- Sopkärlen ställs vid vägen på hämtningsdagens morgon och tas in samma dag.\n- Ljudligt arbete, till exempel gräsklippning, undviker vi söndagar och helgdagar.\n- Lekplatsen och föreningslokalen lämnas städade efter användning.\n\nFrågor om reglerna skickar du till ${EMAIL}.`
    }),
    membersPage({
      name: 'Årsstämma',
      slug: 'arsstamma',
      description:
        'Så går årsstämman till: kallelse, ärenden, motioner och val av styrelse.',
      lede: 'Årsstämman är föreningens högsta beslutande organ, och alla medlemmar har rösträtt.',
      markdown:
        '## Så går stämman till\n\nStyrelsen kallar till årsstämman senast tre veckor i förväg genom anslag och e-post. Kallelsen innehåller dagordningen, verksamhetsberättelsen och förslaget till budget.\n\n## Vad stämman beslutar om\n\n- Årsavgiftens storlek.\n- Om styrelsen beviljas ansvarsfrihet för det gångna året.\n- Vilka som ska sitta i styrelsen under det kommande året.\n- Motioner från medlemmarna.\n\n## Lämna en motion\n\nEn motion är ett förslag från en medlem. Du skickar den skriftligt till styrelsen senast sex veckor före stämman, så hinner styrelsen svara på den i kallelsen.\n\n## Senaste stämman\n\nProtokollet från den senaste årsstämman finns bland de övriga protokollen.'
    }),
    membersPage({
      name: 'Styrelsens dokument',
      slug: 'dokument',
      description:
        'Styrelsens arbetsdokument: anteckningar, underhållsplan, årshjul, kontaktlista och kassarapport.',
      lede: 'Styrelsens egna dokument, som bara visas när du är inloggad.',
      markdown:
        'Här lägger styrelsen sitt arbetsmaterial: anteckningar från arbetsmötena, utkastet till underhållsplan, årshjulet, kontaktlistan och kassarapporten. Utkasten kan ändras innan de läggs fram på årsstämman.\n\nFöreningens öppna handlingar, som stadgarna och budgeten, finns under Handlingar.',
      more: [
        {
          blockType: 'file-area',
          tags: [{ lookupSlug: 'styrelsens-dokument' }]
        }
      ]
    })
  ],

  posts: [
    notice(
      {
        title: 'Städdag på lekplatsen',
        slug: 'staddag-lekplatsen',
        image: 'assoc-notice-playground.jpg',
        description:
          'Vi städar och reparerar lekplatsen tillsammans, och föreningen bjuder på fika.',
        content:
          'Vi samlas vid lekplatsen en lördagsförmiddag för att rensa sandlådan, laga staketet och måla gungorna.\n\nTa med räfsa, handskar och gärna en termos kaffe. Föreningen bjuder på bullar. Barn är välkomna att hjälpa till.\n'
      },
      daysAgo(now, 6)
    ),
    notice(
      {
        title: 'Vattnet stängs av en förmiddag',
        slug: 'vattnet-stangs-av',
        image: 'assoc-notice-watervalve.jpg',
        description:
          'Vattnet i hela området stängs av en förmiddag när ventilerna byts.',
        content:
          'Entreprenören byter två avstängningsventiler på huvudledningen. Under arbetet är vattnet avstängt i hela området, från klockan 8 till omkring klockan 12.\n\nFyll gärna några kannor i förväg. Om vattnet inte är tillbaka klockan 14 ringer du ordföranden.\n'
      },
      daysAgo(now, 19)
    ),
    notice(
      {
        title: 'Nya tider för sophämtningen',
        slug: 'nya-tider-sophamtning',
        image: 'assoc-notice-bins.jpg',
        description:
          'Sophämtningen flyttas till torsdagar, och kärlen ska stå framme klockan 6.',
        content:
          'Kommunen har ändrat hämtningsdag. Från och med nästa månad töms sopkärlen på torsdagar i stället för onsdagar.\n\nKärlen ska stå vid vägen klockan 6 på torsdagsmorgonen. Ställ in dem igen samma dag, så att de inte står kvar över natten.\n'
      },
      daysAgo(now, 41)
    ),
    notice(
      {
        title: 'Ny belysning längs gångvägen',
        slug: 'ny-belysning-gangvagen',
        image: 'assoc-notice-pathlights.jpg',
        description:
          'Gångvägen till bussen får nya lampor med rörelsesensor, och hela området blir ljusare.',
        content:
          'Gångvägen mellan Ljungtäppestigen och busshållplatsen har varit mörk på vintern. Nu byter vi de gamla lamporna mot lampor med rörelsesensor.\n\nArbetet tar två dagar. Under tiden kan gångvägen vara avspärrad en stund. Använd Ljungtäppevägen så länge.\n'
      },
      daysAgo(now, 28)
    ),
    notice(
      {
        title: 'Så fungerar snöröjningen',
        slug: 'sa-fungerar-snorojningen',
        image: 'assoc-notice-snowplough.jpg',
        description:
          'Entreprenören plogar när det har fallit fem centimeter snö. Så här gör du med bilen.',
        content:
          'Entreprenören plogar vägarna när det har fallit fem centimeter snö, oftast före klockan 7. Sandningen görs vid halka.\n\nParkera inte på vägen under natten när det är snöfall i prognosen. En bil som står i vägen gör att plogen inte kommer förbi, och då blir en lång sträcka oplogad.\n'
      },
      daysAgo(now, 118)
    ),
    notice(
      {
        title: 'Gästparkeringen målas om',
        slug: 'gastparkeringen-malas-om',
        image: 'assoc-notice-guestparking.jpg',
        description:
          'Parkeringsrutorna vid föreningslokalen målas om, och platserna spärras av under två dagar.',
        content:
          'Rutorna på gästparkeringen vid föreningslokalen har bleknat. Vi målar om dem under två dagar och spärrar av platserna medan färgen torkar.\n\nBesökare hänvisas till kanten av Ljungtäppestigen under de dagarna.\n'
      },
      daysAgo(now, 170)
    ),
    notice(
      {
        title: 'Inbjudan till årsstämman',
        slug: 'inbjudan-arsstamman',
        description:
          'Kallelse till årsstämman: tid, plats och hur du lämnar en motion.',
        content:
          'Alla medlemmar bjuds in till årsstämman. Dagordningen och verksamhetsberättelsen skickas ut tre veckor i förväg.\n\nStämman hålls klockan 18.00 i föreningslokalen på Ljungtäppevägen 3. Vill du lämna en motion skickar du den skriftligt till styrelsen senast sex veckor före stämman. Mer om hur stämman går till finns i medlemsområdet.\n'
      },
      daysAgo(now, 295)
    ),
    notice(
      {
        title: 'Årsavgiften har skickats ut',
        slug: 'arsavgiften-skickad',
        description:
          'Avin för årsavgiften har skickats till alla fastighetsägare och ska vara betald före månadens slut.',
        content: `Avin för årsavgiften har skickats till alla fastighetsägare. Den ska vara betald före månadens slut.\n\nHar du inte fått avin skriver du till styrelsen på ${EMAIL} och märker mejlet "Kassör". Betala inte till något annat konto än det som står på avin.\n`
      },
      daysAgo(now, 210)
    ),

    minutes(
      {
        title: 'Protokoll från styrelsemöte 11',
        slug: 'protokoll-styrelsemote-11',
        description:
          'Styrelsemöte 11: vattenavstängningen, lekplatsen och nya lampor.',
        content:
          '**Närvarande:** Margareta Åkesson, Tomas Wikström, Elin Sandberg, Jonas Lindgren och Farida Karimi.\n\n**§ 1 Mötet öppnas.** Ordföranden förklarade mötet öppnat.\n\n**§ 2 Vattenavstängningen.** Tomas rapporterade att entreprenören kan byta ventilerna en vardag nästa månad. Styrelsen beslutade att anslå avstängningen och att fråga om hjälp med att sprida informationen.\n\n**§ 3 Lekplatsen.** Farida föreslog en städdag. Styrelsen beslutade att hålla den en lördag och bjuda på fika, till en kostnad av högst 800 kronor.\n\n**§ 4 Ekonomin.** Elin redovisade att kassan stämmer med budgeten.\n\n**§ 5 Nästa möte.** Första tisdagen i nästa månad.\n'
      },
      daysAgo(now, 24)
    ),
    minutes(
      {
        title: 'Protokoll från styrelsemöte 10',
        slug: 'protokoll-styrelsemote-10',
        description:
          'Styrelsemöte 10: sophämtningen, belysningen och gästparkeringen.',
        content:
          '**Närvarande:** Margareta Åkesson, Tomas Wikström, Elin Sandberg, Jonas Lindgren och Gunnar Holm, som ersatte Farida Karimi.\n\n**§ 1 Sophämtningen.** Kommunen flyttar hämtningen till torsdagar. Jonas skriver ett anslag.\n\n**§ 2 Belysningen.** Två offerter på lampor med rörelsesensor hade kommit in. Styrelsen beslutade att anta den lägsta, på 38 400 kronor.\n\n**§ 3 Vägunderhållet.** Styrelsen beslutade att nästa års underhåll av vägarna läggs ut på offert.\n\n**§ 4 Övrigt.** Inga övriga frågor.\n'
      },
      daysAgo(now, 56)
    ),
    minutes(
      {
        title: 'Protokoll från styrelsemöte 9',
        slug: 'protokoll-styrelsemote-9',
        description:
          'Styrelsemöte 9: snöröjningen, avgiften och en fråga från en medlem.',
        content:
          '**Närvarande:** hela styrelsen.\n\n**§ 1 Snöröjningen.** Avtalet med entreprenören förlängdes ett år, med oförändrat pris. Tomas sammanställer reglerna för parkering vid snöfall.\n\n**§ 2 Fråga från en medlem.** En medlem på Ljungtäppestigen undrade om farthindret vid nummer 9 kan flyttas. Styrelsen beslutade att mäta trafiken innan den svarar.\n\n**§ 3 Avgiften.** Elin rapporterade att alla avier är betalda utom två, och att hon skickar en påminnelse.\n'
      },
      daysAgo(now, 89)
    ),
    minutes(
      {
        title: 'Protokoll från styrelsemöte 8',
        slug: 'protokoll-styrelsemote-8',
        description:
          'Styrelsemöte 8: kallelsen till årsstämman och underhållsplanen.',
        content:
          '**Närvarande:** Margareta Åkesson, Tomas Wikström, Elin Sandberg, Jonas Lindgren och Farida Karimi.\n\n**§ 1 Årsstämman.** Styrelsen beslutade om dagordning och fastställde att kallelsen skickas ut tre veckor före stämman.\n\n**§ 2 Underhållsplanen.** Tomas visade planen för vägarna de kommande fem åren. Styrelsen beslutade att lägga fram den för stämman.\n\n**§ 3 Motioner.** Motionstiden går ut sex veckor före stämman och anges i kallelsen.\n'
      },
      daysAgo(now, 300)
    ),
    minutes(
      {
        title: 'Protokoll från årsstämman',
        slug: 'protokoll-arsstamman',
        description:
          'Årsstämman: verksamhetsberättelsen, ansvarsfrihet, budgeten och valet av styrelse.',
        content:
          '**Närvarande:** 31 av 46 fastigheter, varav 4 genom fullmakt.\n\n**§ 1 Stämman öppnas.** Margareta Åkesson öppnade stämman. Stämman valde Gunnar Holm till ordförande för mötet och Jonas Lindgren till sekreterare.\n\n**§ 2 Verksamhetsberättelsen.** Berättelsen lades till handlingarna.\n\n**§ 3 Ansvarsfrihet.** Stämman beviljade styrelsen ansvarsfrihet för det gångna året.\n\n**§ 4 Budget och avgift.** Stämman fastställde budgeten och beslutade att årsavgiften höjs med 200 kronor på grund av dyrare snöröjning.\n\n**§ 5 Val.** Stämman omvalde hela styrelsen och valde Gunnar Holm till suppleant.\n\n**§ 6 Motioner.** Inga motioner hade lämnats in.\n'
      },
      daysAgo(now, 240)
    ),
    minutes(
      {
        title: 'Protokoll från styrelsemöte 7',
        slug: 'protokoll-styrelsemote-7',
        description:
          'Styrelsemöte 7: bokslutet, lekplatsen och en vattenläcka.',
        content:
          '**Närvarande:** Margareta Åkesson, Tomas Wikström, Elin Sandberg och Jonas Lindgren.\n\n**§ 1 Bokslutet.** Elin lade fram bokslutet. Resultatet var 12 500 kronor bättre än budgeten, mest tack vare en mild vinter.\n\n**§ 2 Vattenläckan.** En läcka på huvudledningen vid Ljungtäppestigen lagades i förra veckan. Kostnaden blev 9 200 kronor.\n\n**§ 3 Lekplatsen.** Staketet behöver bytas. Farida får i uppdrag att begära offert.\n'
      },
      daysAgo(now, 335)
    )
  ],

  navigation: [
    pageLink('home'),
    pageLink('about'),
    pageLink('styrelsen'),
    pageLink('news'),
    pageLink('handlingar'),
    pageLink('contact'),
    {
      label: 'Medlemmar',
      children: ['protokoll', 'stadgar', 'arsstamma', 'dokument'].map(
        (lookupSlug) => ({ reference: { relationTo: 'pages', lookupSlug } })
      )
    }
  ],

  siteSettings: {
    ...starter.siteSettings,
    general: {
      ...starter.siteSettings?.general,
      appName: APP_NAME,
      landingPage: { lookupSlug: 'home' },
      icon: showcaseIcon('showcase-samfalligheten'),
      // One theme, its own: no selector, and no theme cookie to declare
      themes: [],
      customThemes: [{ lookupSlug: 'samfalligheten' }],
      defaultTheme: 'samfalligheten',
      // Light whatever the visitor's system says, as tours: the look is a
      // notice board, not a dark app
      colorScheme: 'light'
    },
    footer: {
      enabled: true,
      variant: 'expanded',
      linkSource: 'navigation',
      tagline: `${ASSOCIATION}. ${ADDRESS}.`,
      contact: [
        {
          platform: 'email',
          email: EMAIL,
          withLabel: true,
          label: EMAIL
        },
        { platform: 'phone', phone: PHONE, withLabel: true, label: PHONE }
      ],
      showCopyright: true,
      copyright: `© {year} ${ASSOCIATION}`,
      showVersion: false
    },
    forms: { retentionDays: 365 },
    legal: { privacyPage: { lookupSlug: 'privacy' } }
  }
});
