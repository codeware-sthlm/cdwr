import { renderLegalTemplate } from '@codeware/app-cms/util/content-templates';
import type {
  BundledStockMediaFile,
  SiteDefinition,
  TourDefinition
} from '@codeware/shared/util/seed';

import { privacyFacts, showcaseIcon, stockPhoto } from './showcase-helpers';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The Monday on or after `weeks` weeks from `from`, as an ISO date.
 *
 * Computed in UTC, so the answer does not depend on the machine's time zone.
 * Departures are stated relative to today, so a tour created from this
 * definition always lies ahead.
 */
export const departsIn = (weeks: number, from: Date): string => {
  const target = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()) +
      weeks * 7 * DAY_MS
  );
  // Sunday is 0, so a Tuesday needs six days and a Monday none
  const untilMonday = (8 - target.getUTCDay()) % 7;

  return new Date(target.getTime() + untilMonday * DAY_MS)
    .toISOString()
    .slice(0, 10);
};

/** Signups close two weeks before the departure, as an ISO date. */
export const bookingDeadlineFor = (departureDate: string): string =>
  new Date(Date.parse(`${departureDate}T00:00:00Z`) - 14 * DAY_MS)
    .toISOString()
    .slice(0, 10);

/** The dates of a tour that takes bookings, `weeks` ahead of `now` */
const departure = (weeks: number, now: Date) => {
  const departureDate = departsIn(weeks, now);

  return { departureDate, bookingDeadline: bookingDeadlineFor(departureDate) };
};

type Locale = 'en' | 'sv';

/** A definition as a translation states it: the main one without its own translations */
type TwinDefinition = Omit<SiteDefinition, 'translations'>;

type PlaceKey = 'saltorpet' | 'ejdergrundet' | 'lavhojden' | 'sjobodkilen';

type TourKey =
  | 'trailWeek'
  | 'kayakWeekend'
  | 'jamtland'
  | 'bohuslan'
  | 'paddleAndTrail'
  | 'expedition';

type FieldCopy = { label: string; placeholder: string };

/** The copy of one tour; its slug, price, dates and image are structure */
type TourCopy = {
  title: string;
  summary: string;
  destination: string;
  duration: string;
  /** Only the tour that takes no bookings states one */
  departureNote?: string;
  included: Array<string>;
  /** What this tour leaves out besides `ToursCopy.notIncluded` */
  notIncludedExtra: Array<string>;
  /** One entry per day, in the order of the tour's stops */
  itinerary: Array<{ title: string; description: string }>;
  content: string;
};

/** Everything a visitor reads, once per locale. What identifies a document is not here. */
type ToursCopy = {
  contactForm: {
    subject: string;
    submitLabel: string;
    confirmation: string;
    name: FieldCopy;
    email: FieldCopy;
    message: FieldCopy;
  };
  placeNotes: Record<PlaceKey, string>;
  /** What every tour leaves out */
  notIncluded: Array<string>;
  tours: Record<TourKey, TourCopy>;
  pages: {
    home: {
      name: string;
      metaTitle: string;
      metaDescription: string;
      heroHeading: string;
      heroLede: string;
      seeTours: string;
      aboutUs: string;
      toursTitle: string;
      toursDescription: string;
      calloutHeading: string;
      calloutBody: string;
      calloutLink: string;
      faq: string;
    };
    tours: { name: string; title: string; description: string };
    news: { name: string; heading: string; lede: string };
    about: {
      name: string;
      header: string;
      markdown: string;
      eyebrow: string;
      heading: string;
      items: Array<{ title: string; description: string }>;
    };
    contact: {
      name: string;
      header: string;
      markdown: string;
      intro: string;
    };
    privacy: { name: string; markdown: string };
  };
  posts: Array<{ title: string; content: string }>;
  footerTagline: string;
};

/** The home page hero, the About collage and the news posts' heroes */
const HOME_HERO: BundledStockMediaFile =
  'stock-tours-home-hero-skerry-dusk.jpg';
const ABOUT_COLLAGE = [
  'stock-tours-about-group-trail.jpg',
  'stock-tours-about-hut-stove.jpg',
  'stock-tours-about-kayak-deck.jpg',
  'stock-tours-about-boots-jetty.jpg'
] as const satisfies ReadonlyArray<BundledStockMediaFile>;
const POST_HEROES = [
  'stock-tours-news-newloop.jpg',
  'stock-tours-news-packing.jpg',
  'stock-tours-news-firstpaddle.jpg'
] as const satisfies ReadonlyArray<BundledStockMediaFile>;

/** The company's name is not translated */
const BRAND = 'Spår & Skär';

/** The details the privacy page is rendered with, in either locale */
const privacyVars = {
  ...privacyFacts,
  published: true,
  forms: true,
  tenantName: BRAND,
  contactEmail: 'showcase@cdwr.io',
  tourSignups: true,
  analytics: true,
  // One theme, so no switcher and no theme cookie to declare
  themeSwitch: false,
  // Visitors are invited to log in as the demo user
  memberSignIn: true
};

const privacyMarkdown = (locale: Locale) =>
  renderLegalTemplate('privacy', locale, privacyVars).markdown;

const copy = {
  en: {
    contactForm: {
      subject: 'New message from {{email}} at Spår & Skär',
      submitLabel: 'Send message',
      confirmation: 'Thank you! We will answer within two working days.',
      name: { label: 'Your name', placeholder: 'Anna Example' },
      email: { label: 'Your email', placeholder: 'you@example.com' },
      message: {
        label: 'How can we help?',
        placeholder: 'Which tour are you thinking about?'
      }
    },

    placeNotes: {
      saltorpet:
        'A timber lodge with a sauna, eight minutes from the High Coast trail.',
      ejdergrundet:
        'Our base on the Sörmland coast: boats, a bunk house and a sheltered bay for the first lesson.',
      lavhojden:
        'A mountain cabin at the foot of the Jämtland fells, with a wood-fired sauna.',
      sjobodkilen:
        'A kayak centre on the Bohuslän coast, with sea kayaks for every size of paddler.'
    },

    notIncluded: ['Travel to and from the meeting point', 'Insurance'],

    tours: {
      trailWeek: {
        title: 'High Coast Trail Week',
        summary:
          'Seven days on the Kuststigen footpath, from hill-top views to quiet bays, sleeping in the same lodge every night.',
        destination: 'Höga kusten, Sweden',
        duration: '7 days',
        included: [
          'Six nights at Sältorpet Lodge, full board',
          'Packed lunch on every trail day',
          'Luggage transport between the lodge and the trailheads',
          'A local guide throughout'
        ],
        notIncludedExtra: [],
        itinerary: [
          {
            title: 'Arrival and a first evening walk',
            description:
              'Check in at the lodge, meet the group over dinner and walk down to the shore before dark.'
          },
          {
            title: 'Up to the ridge',
            description:
              'A steady climb through spruce forest to the first of the high views over the coast, about 14 km.'
          },
          {
            title: 'The old fishing villages',
            description:
              'A gentler day along the water, with coffee in a boathouse and a swim for those who dare.'
          },
          {
            title: 'The long day',
            description:
              'The longest stage, 20 km over open rock and back down to the sea. Start early and bring a good pair of boots.'
          },
          {
            title: 'Rest day at the lodge',
            description:
              'Sauna, books and an optional short walk. Nobody is counting steps today.'
          },
          {
            title: 'The last summit',
            description:
              'A final climb with a view down the whole coastline, then a long lunch in the sun.'
          },
          {
            title: 'Departure',
            description: 'Breakfast, a group photo and the road home.'
          }
        ],
        content:
          '## About the route\nThe High Coast rises out of the Gulf of Bothnia faster than almost anywhere else on Earth, and the trail follows it: forest, bare rock, then the sea again. The days are 12 to 20 km, with a lodge bed to come back to each night.\n\n## Good to know\nGroups are small, so book early. You should be comfortable walking six to seven hours with a light daypack.\n'
      },
      kayakWeekend: {
        title: 'Archipelago Kayak Weekend',
        summary:
          'Three days between the islands of the Sörmland archipelago, with a camp on a bare rock island and no experience needed.',
        destination: "Sörmland's archipelago, Sweden",
        duration: '3 days',
        included: [
          'Kayak, paddle, spray skirt and life jacket',
          'Two nights, one in a bunk house and one in a tent',
          'All meals, cooked on the island',
          'Two guides on the water'
        ],
        notIncludedExtra: [],
        itinerary: [
          {
            title: 'Learn to paddle',
            description:
              'Meet at the kayak base, practise strokes and a safe exit in the sheltered bay, then a first short paddle to the nearest island.'
          },
          {
            title: 'Island hopping',
            description:
              'Ten to fifteen kilometres across the open stretches, lunch on a warm rock and a night in a tent under a very wide sky.'
          },
          {
            title: 'Back to the base',
            description:
              'A calm paddle home with the wind behind you, then a hot shower and a late coffee before everyone heads off.'
          }
        ],
        content:
          '## Who it is for\nFirst-timers and anyone who has paddled a few times. We choose the route on the morning, by the wind, so the weekend always fits the group.\n\n## Good to know\nYou need to be able to swim. Bring warm layers even on a good forecast: the water keeps the air cool at night.\n'
      },
      jamtland: {
        title: 'Jämtland Peaks and Huts',
        summary:
          'Six days above the tree line in the Jämtland mountains, hut to hut with a guide who knows every ridge.',
        destination: 'Jämtland mountains, Sweden',
        duration: '6 days',
        included: [
          'Five nights in mountain huts and at Lavhöjden Cabin',
          'Breakfast and dinner every day, trail lunches',
          'A certified mountain guide',
          'Emergency radio and first-aid kit'
        ],
        notIncludedExtra: ['Sleeping bag liner (can be rented)'],
        itinerary: [
          {
            title: 'Gather at the cabin',
            description:
              'Gear check, a briefing on the route and an early dinner. The mountain weather decides the order of the days.'
          },
          {
            title: 'Into the high country',
            description:
              'The first climb above the tree line, about 15 km, to a hut by a quiet tarn.'
          },
          {
            title: 'The ridge walk',
            description:
              'The best day of the week: a long, open ridge with views in every direction.'
          },
          {
            title: 'Valley and waterfalls',
            description:
              'A lower, softer day through birch forest and past two waterfalls, with time to rest tired legs.'
          },
          {
            title: 'The last hut',
            description:
              'A short walk to a small hut at the foot of the highest peak, and an evening of stories around the stove.'
          },
          {
            title: 'Down to the cabin',
            description:
              'The final descent, a sauna and a farewell dinner at the cabin.'
          }
        ],
        content:
          '## What to expect\nDays are five to eight hours on foot, over rock and open ground. The huts are simple: bunks, a stove and a shared kitchen.\n\n## Good to know\nGroups are small, since the huts are. Weather in the mountains changes fast, and we change the route when it does.\n'
      },
      bohuslan: {
        title: 'Bohuslän Coast Paddle',
        summary:
          'Five days along the granite coast of Bohuslän, paddling between fjord, skerries and fishing harbours.',
        destination: 'Bohuslän, Sweden',
        duration: '5 days',
        included: [
          'Sea kayak, paddle, spray skirt and life jacket',
          'Four nights in cabins at the kayak base and in harbour hostels',
          'Breakfast and dinner every day',
          'Two guides and a support boat'
        ],
        notIncludedExtra: [],
        itinerary: [
          {
            title: 'Sea kayak school',
            description:
              'Fit your kayak, practise rescues in the harbour and finish with a short paddle out to the first skerries.'
          },
          {
            title: 'Out to the outer islands',
            description:
              'A 16 km day to the outermost islands, with swells to match and a night in a harbour hostel.'
          },
          {
            title: 'The fishing harbours',
            description:
              'A shorter paddle and a long lunch of fresh shrimp, then time to explore the harbour on foot.'
          },
          {
            title: 'Fjord crossing',
            description:
              'Across the fjord and up its sheltered side, with granite cliffs on both hands.'
          },
          {
            title: 'Home to the base',
            description: 'A last easy paddle home and a farewell dinner.'
          }
        ],
        content:
          '## About the paddling\nDays are 12 to 18 km. Sea conditions decide the route, and the guides are happy to shorten a day if the group wants it.\n\n## Good to know\nYou should have paddled before and be comfortable in a loaded sea kayak. The support boat carries your luggage between stops.\n'
      },
      paddleAndTrail: {
        title: 'High Coast Paddle and Trail',
        summary:
          'Four days that mix the two: paddle the fjord in the morning, walk to the summit in the afternoon.',
        destination: 'Höga kusten, Sweden',
        duration: '4 days',
        included: [
          'Three nights at Sältorpet Lodge, full board',
          'Kayak, paddle, spray skirt and life jacket',
          'Packed lunch on every day',
          'A guide for the walking and a guide for the paddling'
        ],
        notIncludedExtra: [],
        itinerary: [
          {
            title: 'Arrival and a calm paddle',
            description:
              'Check in, then an easy evening paddle in the lodge bay to get used to the boats.'
          },
          {
            title: 'Fjord morning, summit afternoon',
            description:
              'A paddle along the shore before lunch, then a climb to the viewpoint above the bay.'
          },
          {
            title: 'The big loop',
            description:
              'A longer walk on the coastal trail, with a short paddle back across the water to the lodge.'
          },
          {
            title: 'Departure',
            description: 'A slow breakfast and the road home.'
          }
        ],
        content:
          '## A bit of both\nIf you cannot choose between boots and boats, choose this. Each day has some of each, and none is longer than six hours in total.\n\n## Good to know\nNo experience is needed for either, and the groups are small.\n'
      },
      expedition: {
        title: 'Bohuslän to Norway Sea Kayak Expedition',
        summary:
          'Ten days of sea kayaking from the Swedish skerries across the border to the Norwegian fjords. Register your interest and we will write when the route opens.',
        destination: 'Bohuslän, Sweden, and southern Norway',
        duration: '10 days',
        departureNote: 'Dates to be confirmed, register your interest',
        included: [
          'Nine nights, in cabins, hostels and tents',
          'All meals',
          'Sea kayak, paddle, spray skirt and life jacket',
          'Two guides and a support boat'
        ],
        notIncludedExtra: ['Passport (required to cross the border)'],
        itinerary: [
          {
            title: 'Start at the kayak centre',
            description:
              'Gear check, rescue practice and a briefing on the crossing.'
          },
          {
            title: 'North along the skerries',
            description:
              'Four days of steady paddling north through the granite archipelago.'
          },
          {
            title: 'Across the border',
            description:
              'The longest day, around 25 km, ending at a harbour on the Norwegian side.'
          },
          {
            title: 'The fjords',
            description:
              'Three days into the Norwegian fjords, with one rest day built in.'
          },
          {
            title: 'Departure',
            description: 'Return by road with the support boat and the kayaks.'
          }
        ],
        content:
          '## An expedition\nThis is the biggest trip we run. We only set a date when enough paddlers have registered, so say you are interested and you will hear from us first.\n\n## Good to know\nYou need solid sea kayak experience and good fitness. We confirm the plan with every paddler before the date is set.\n'
      }
    },

    pages: {
      home: {
        name: 'Home',
        metaTitle: 'Hiking and kayak tours in Sweden',
        metaDescription:
          'Spår & Skär runs small-group hiking and kayak tours on the High Coast, in the Sörmland archipelago, the Jämtland mountains and Bohuslän.',
        heroHeading: 'Hike the ridges. Paddle the coast.',
        heroLede:
          'Small-group hiking and kayak tours in Sweden, led by guides who live where we go. Pick a trail or a coastline and join the next departure.',
        seeTours: 'See the tours',
        aboutUs: 'About us',
        toursTitle: 'Next departures',
        toursDescription:
          'Three trips with places left. Every one is small, guided and sets off on a Monday.',
        calloutHeading: 'Not sure which tour fits?',
        calloutBody:
          'Tell us how much you walk or paddle, and what you would like to see. We will suggest a tour that suits you.',
        calloutLink: 'Ask us',
        faq: '## Questions we often get\n\n### Do I need to be fit?\nYou need to be comfortable on your feet for the walking tours and in a boat for the paddling ones. Each tour page says how many hours a day to expect.\n\n### Can I come alone?\nYes. Most groups are a mix of people who came alone and people who came together, and the guides make sure nobody is left out.\n\n### What if the weather is bad?\nWe change the route, not the standard. A guide who knows the area picks the safest option for the day, and cancels a day only when it is not safe to go out.\n\n### What happens if a tour is full?\nYou can join the waiting list. We write to you if a place opens up.\n\n### How do I book?\nPick a tour and sign up on its page. You pay after we have confirmed your place. Signups close two weeks before the departure.\n'
      },
      tours: {
        name: 'Tours',
        title: 'Tours',
        description:
          'Hiking and kayak tours in small groups, from the High Coast to the Bohuslän skerries.'
      },
      news: {
        name: 'News',
        heading: 'News',
        lede: 'What is happening at Spår & Skär: new routes, tips and notes from the trail.'
      },
      about: {
        name: 'About',
        header: 'About Spår & Skär',
        markdown:
          '## A small agency with a lot of mud on its boots\nSpår & Skär is a small agency for hiking and kayak tours in Sweden. We started with one trail and one borrowed kayak, and we still run every tour ourselves.\n\nOur guides live in the areas they lead, in Höga kusten, Sörmland, Jämtland and Bohuslän. They know where the wind drops and where the view opens, and they are the same people you meet on the first evening and on the last.\n\n## How we run a tour\n- Small groups, so everyone knows the guide by name.\n- At least two guides on the water.\n- A route that follows the weather, and a plan B for every day.\n- Food that is cooked, not just packed.\n\n## Where we go\nFour places, each with a base we have come to know well: a lodge on the High Coast, a kayak base in the Sörmland archipelago, a cabin in the Jämtland mountains and a kayak centre on the Bohuslän coast.\n',
        eyebrow: 'What we care about',
        heading: 'Slow, small and safe',
        items: [
          {
            title: 'Small groups',
            description:
              'A handful of people, so everyone gets to know each other and the guide.'
          },
          {
            title: 'Safety first',
            description:
              'Certified guides, radios, first-aid kits and a plan B for every day.'
          },
          {
            title: 'Local people',
            description:
              'Our guides live in the places we visit, and so do the people who cook for us.'
          }
        ]
      },
      contact: {
        name: 'Contact',
        header: 'Get in touch',
        markdown:
          '## Say hello\nQuestions about a tour, the gear or the fitness you need? Write to us and we will answer within two working days.\n\n**Spår & Skär**\nStockholm\n\nPhone: 070-174 06 05\nEmail: showcase@cdwr.io\n',
        intro: '## Send us a message'
      },
      privacy: { name: 'Privacy', markdown: privacyMarkdown('en') }
    },

    posts: [
      {
        title: 'A new route on the High Coast',
        content:
          '# A new route on the High Coast\nThis season we have added a loop that starts and ends at Sältorpet Lodge, so you can walk the coast without moving your luggage.\n\nThe loop is four days, with a climb each day and a swim for those who want one. It is part of the High Coast Paddle and Trail tour.\n'
      },
      {
        title: 'How to pack for a hut tour',
        content:
          '# How to pack for a hut tour\nThe mountain huts are simple, and the best packing list is a short one.\n\n## What goes in the bag\n- A sleeping bag liner and a warm layer for the evenings.\n- Two pairs of socks you can keep dry.\n- A rain jacket, even when the forecast is clear.\n- A headlamp with spare batteries.\n\nWe carry the rest: food, a first-aid kit and a radio.\n'
      },
      {
        title: 'Your first paddle: what to expect',
        content:
          '# Your first paddle: what to expect\nMost people who join the Archipelago Kayak Weekend have never sat in a sea kayak. That is fine.\n\nWe start in the sheltered bay with a lesson in strokes and a safe exit. Then we paddle out together at the pace of the slowest boat, and nobody is ever left behind.\n'
      }
    ],

    footerTagline: 'Hiking and kayak tours in Sweden, in small groups.'
  },

  sv: {
    contactForm: {
      subject: 'Nytt meddelande från {{email}} till Spår & Skär',
      submitLabel: 'Skicka meddelande',
      confirmation: 'Tack! Vi svarar inom två arbetsdagar.',
      name: { label: 'Ditt namn', placeholder: 'Anna Exempel' },
      email: { label: 'Din e-postadress', placeholder: 'you@example.com' },
      message: {
        label: 'Hur kan vi hjälpa dig?',
        placeholder: 'Vilken resa funderar du på?'
      }
    },

    placeNotes: {
      saltorpet:
        'Ett timrat boende med bastu, åtta minuters väg från leden längs Höga kusten.',
      ejdergrundet:
        'Vår bas vid Sörmlandskusten: kajaker, en sovstuga och en skyddad vik där den första lektionen hålls.',
      lavhojden:
        'En fjällstuga vid foten av Jämtlandsfjällen, med vedeldad bastu.',
      sjobodkilen:
        'Ett kajakcenter vid Bohuskusten, med havskajaker som passar alla paddlare, stora som små.'
    },

    notIncluded: ['Resa till och från mötesplatsen', 'Försäkring'],

    tours: {
      trailWeek: {
        title: 'Vandringsvecka på Höga kusten',
        summary:
          'Sju dagar längs Kuststigen, från utsiktsberg till stilla vikar, och samma boende varje natt.',
        destination: 'Höga kusten, Sverige',
        duration: '7 dagar',
        included: [
          'Sex nätter på Sältorpet Lodge, helpension',
          'Matsäck varje vandringsdag',
          'Bagagetransport mellan boendet och dagens startpunkter',
          'Lokal guide under hela resan'
        ],
        notIncludedExtra: [],
        itinerary: [
          {
            title: 'Ankomst och en första kvällspromenad',
            description:
              'Du checkar in på boendet, träffar gruppen över middagen och promenerar ner till havet innan det blir mörkt.'
          },
          {
            title: 'Upp till bergskammen',
            description:
              'En jämn stigning genom granskog till den första av de höga utsikterna över kusten, ungefär 14 km.'
          },
          {
            title: 'De gamla fiskelägena',
            description:
              'En lugnare dag längs vattnet, med kaffe i ett båthus och ett dopp för den som vågar.'
          },
          {
            title: 'Den långa dagen',
            description:
              'Veckans längsta etapp, 20 km över kalt berg och ner till havet igen. Starta tidigt och ta med ett par bra kängor.'
          },
          {
            title: 'Vilodag på boendet',
            description:
              'Bastu, böcker och en kort promenad om du vill. I dag räknar ingen steg.'
          },
          {
            title: 'Den sista toppen',
            description:
              'En sista uppförsbacke med utsikt över hela kustlinjen, följd av en lång lunch i solen.'
          },
          {
            title: 'Avresa',
            description: 'Frukost, en gruppbild och sedan hemfärd.'
          }
        ],
        content:
          '## Om sträckan\nHöga kusten reser sig ur Bottenhavet snabbare än nästan någon annanstans på jorden, och leden följer med: skog, kalt berg och sedan havet igen. Etapperna är 12 till 20 km långa, och varje kväll väntar en säng på boendet.\n\n## Bra att veta\nGrupperna är små, så boka i god tid. Du bör vara van att gå sex till sju timmar med en lätt dagsäck.\n'
      },
      kayakWeekend: {
        title: 'Kajakhelg i skärgården',
        summary:
          'Tre dagar bland öarna i Sörmlands skärgård, med tältnatt på en kal klippö. Ingen erfarenhet behövs.',
        destination: 'Sörmlands skärgård, Sverige',
        duration: '3 dagar',
        included: [
          'Kajak, paddel, kajakkjol och flytväst',
          'Två nätter, en i sovstuga och en i tält',
          'All mat, lagad på ön',
          'Två guider på vattnet'
        ],
        notIncludedExtra: [],
        itinerary: [
          {
            title: 'Lär dig paddla',
            description:
              'Vi samlas vid kajakbasen och övar paddeltag och hur man tryggt tar sig ur kajaken om den kantrar, i den skyddade viken. Sedan gör vi en första kort paddling till närmaste ö.'
          },
          {
            title: 'Från ö till ö',
            description:
              'Tio till femton kilometer, delvis över öppet vatten, lunch på en varm klippa och en natt i tält under en mycket vid himmel.'
          },
          {
            title: 'Tillbaka till basen',
            description:
              'En lugn paddling hem med vinden i ryggen, sedan en varm dusch och en kopp kaffe i lugn och ro innan alla beger sig hemåt.'
          }
        ],
        content:
          '## Vem passar resan för?\nFör dig som aldrig suttit i en kajak och för dig som paddlat några gånger. Vi väljer rutt på morgonen efter vindförhållandena, så att helgen alltid passar gruppen.\n\n## Bra att veta\nDu måste kunna simma. Ta med varma kläder även om prognosen ser bra ut: det blir svalt vid vattnet på natten.\n'
      },
      jamtland: {
        title: 'Jämtlandstoppar och fjällstugor',
        summary:
          'Sex dagar ovanför trädgränsen i Jämtlandsfjällen, från stuga till stuga med en guide som känner varje bergskam.',
        destination: 'Jämtlandsfjällen, Sverige',
        duration: '6 dagar',
        included: [
          'Fem nätter i fjällstugor och på Lavhöjden Cabin',
          'Frukost och middag varje dag samt matsäck under vandringsdagarna',
          'En certifierad fjällguide',
          'Nödradio och utrustning för första hjälpen'
        ],
        notIncludedExtra: ['Lakanspåse till sovsäcken (kan hyras)'],
        itinerary: [
          {
            title: 'Samling vid stugan',
            description:
              'Utrustningskontroll, genomgång av rutten och en tidig middag. Fjällvädret avgör i vilken ordning dagarna går.'
          },
          {
            title: 'In i högfjällen',
            description:
              'Den första stigningen ovanför trädgränsen, cirka 15 km, till en fjällstuga vid en stilla tjärn.'
          },
          {
            title: 'Kamvandringen',
            description:
              'Veckans bästa dag: en lång, öppen bergskam med utsikt åt alla håll.'
          },
          {
            title: 'Dalen och vattenfallen',
            description:
              'En lägre och mjukare dag genom björkskog och förbi två vattenfall, med tid att vila trötta ben.'
          },
          {
            title: 'Den sista fjällstugan',
            description:
              'En kort vandring till en liten stuga vid foten av det högsta berget, och en kväll med berättelser kring kaminen.'
          },
          {
            title: 'Ner till stugan',
            description:
              'Den sista nedstigningen, bastu och en avskedsmiddag på Lavhöjden Cabin.'
          }
        ],
        content:
          '## Det här kan du vänta dig\nDagarna är fem till åtta timmar till fots, över berg och öppen mark. Fjällstugorna är enkla: våningssängar, en kamin och ett gemensamt kök.\n\n## Bra att veta\nGrupperna är små, eftersom fjällstugorna är det. Vädret i fjällen slår om snabbt, och vi ändrar rutten när det gör det.\n'
      },
      bohuslan: {
        title: 'Paddling längs Bohuskusten',
        summary:
          'Fem dagar längs Bohusläns granitkust, med paddling mellan fjord, skär och fiskehamnar.',
        destination: 'Bohuslän, Sverige',
        duration: '5 dagar',
        included: [
          'Havskajak, paddel, kajakkjol och flytväst',
          'Fyra nätter i stugor vid kajakbasen och på hamnvandrarhem',
          'Frukost och middag varje dag',
          'Två guider och en följebåt'
        ],
        notIncludedExtra: [],
        itinerary: [
          {
            title: 'Havskajakskola',
            description:
              'Du får din kajak, övar räddningsmoment i hamnen och avslutar med en kort paddling ut till de första skären.'
          },
          {
            title: 'Ut till ytterskären',
            description:
              'En etapp på 16 km ut till de yttersta öarna, med havsdyning på köpet och en natt på ett hamnvandrarhem.'
          },
          {
            title: 'Fiskehamnarna',
            description:
              'En kortare paddling och en lång lunch med färska räkor, sedan tid att utforska hamnen till fots.'
          },
          {
            title: 'Fjordöverfarten',
            description:
              'Över fjorden och sedan upp längs den skyddade sidan, med granitklippor på båda sidor.'
          },
          {
            title: 'Hem till basen',
            description: 'En sista lugn paddling hem och en avskedsmiddag.'
          }
        ],
        content:
          '## Om paddlingen\nDagarna är 12 till 18 km långa. Havsförhållandena avgör rutten, och guiderna förkortar gärna en dag om gruppen vill det.\n\n## Bra att veta\nDu bör ha paddlat förut och känna dig trygg i en lastad havskajak. Följebåten tar med ditt bagage mellan etapperna.\n'
      },
      paddleAndTrail: {
        title: 'Paddla och vandra på Höga kusten',
        summary:
          'Fyra dagar med lite av varje: paddla på fjorden på förmiddagen och vandra upp till toppen på eftermiddagen.',
        destination: 'Höga kusten, Sverige',
        duration: '4 dagar',
        included: [
          'Tre nätter på Sältorpet Lodge, helpension',
          'Kajak, paddel, kajakkjol och flytväst',
          'Matsäck varje dag',
          'En guide för vandringen och en guide för paddlingen'
        ],
        notIncludedExtra: [],
        itinerary: [
          {
            title: 'Ankomst och en lugn paddling',
            description:
              'Du checkar in och gör sedan en lugn kvällspaddling i viken vid boendet, så att du hinner vänja dig vid kajakerna.'
          },
          {
            title: 'Fjord på förmiddagen, topp på eftermiddagen',
            description:
              'Paddling längs stranden före lunch, sedan en vandring upp till utsiktsplatsen ovanför viken.'
          },
          {
            title: 'Den stora rundan',
            description:
              'En längre vandring på kustleden och sedan en kort paddling tillbaka över vattnet till boendet.'
          },
          {
            title: 'Avresa',
            description: 'En lång, lugn frukost och sedan hemfärd.'
          }
        ],
        content:
          '## Lite av varje\nOm du inte kan välja mellan kängor och kajak, välj den här resan. Varje dag har lite av båda, och ingen dag är längre än sex timmar sammanlagt.\n\n## Bra att veta\nDu behöver ingen erfarenhet av varken vandring eller paddling, och grupperna är små.\n'
      },
      expedition: {
        title: 'Havskajakexpedition från Bohuslän till Norge',
        summary:
          'Tio dagar med havskajak från de svenska skären över gränsen till de norska fjordarna. Anmäl ditt intresse så hör vi av oss när rutten öppnar.',
        destination: 'Bohuslän, Sverige, och södra Norge',
        duration: '10 dagar',
        departureNote: 'Datum fastställs senare, anmäl ditt intresse',
        included: [
          'Nio nätter i stugor, på vandrarhem och i tält',
          'All mat',
          'Havskajak, paddel, kajakkjol och flytväst',
          'Två guider och en följebåt'
        ],
        notIncludedExtra: ['Pass (krävs för att korsa gränsen)'],
        itinerary: [
          {
            title: 'Start vid kajakcentret',
            description:
              'Utrustningskontroll, räddningsövning och en genomgång av gränsöverfarten.'
          },
          {
            title: 'Norrut längs skären',
            description:
              'Fyra dagars jämn paddling norrut genom granitskärgården.'
          },
          {
            title: 'Över gränsen',
            description:
              'Den längsta dagen, omkring 25 km, som slutar i en hamn på norska sidan.'
          },
          {
            title: 'Fjordarna',
            description:
              'Tre dagar in i de norska fjordarna, med en vilodag inlagd.'
          },
          {
            title: 'Avresa',
            description: 'Hemfärd landvägen, med följebåten och kajakerna.'
          }
        ],
        content:
          '## En expedition\nDet här är den största resan vi arrangerar. Vi bestämmer datum först när tillräckligt många paddlare har anmält sig, så säg till att du är intresserad, så hör du av oss först.\n\n## Bra att veta\nDu behöver gedigen erfarenhet av havskajak och bra kondition. Vi stämmer av planen med varje paddlare innan datumet fastställs.\n'
      }
    },

    pages: {
      home: {
        name: 'Hem',
        metaTitle: 'Vandrings- och kajakresor i Sverige',
        metaDescription:
          'Spår & Skär arrangerar vandrings- och kajakresor i små grupper på Höga kusten, i Sörmlands skärgård, i Jämtlandsfjällen och i Bohuslän.',
        heroHeading: 'Vandra längs bergskammarna. Paddla längs kusten.',
        heroLede:
          'Vandrings- och kajakresor i små grupper i Sverige, med guider som bor där vi åker. Välj en led eller en kuststräcka och följ med på nästa avresa.',
        seeTours: 'Se resorna',
        aboutUs: 'Om oss',
        toursTitle: 'Nästa avresor',
        toursDescription:
          'Tre resor med platser kvar. Alla är små, guidade och startar en måndag.',
        calloutHeading: 'Osäker på vilken resa som passar?',
        calloutBody:
          'Berätta hur mycket du vandrar eller paddlar och vad du helst vill se, så föreslår vi en resa som passar dig.',
        calloutLink: 'Fråga oss',
        faq: '## Frågor vi ofta får\n\n### Måste jag vara vältränad?\nDu ska känna dig trygg på benen på vandringsresorna och i en båt på paddlingsresorna. På varje resas sida står det hur många timmar om dagen du kan räkna med.\n\n### Kan jag åka ensam?\nJa. De flesta grupper består av både människor som kommit ensamma och människor som kommit tillsammans, och guiderna ser till att ingen blir utanför.\n\n### Vad händer om vädret är dåligt?\nVi ändrar rutten, inte kvaliteten. En guide som känner området väljer det säkraste alternativet för dagen, och ställer bara in en dag när det inte är säkert att ge sig ut.\n\n### Vad händer om en resa är full?\nDu kan ställa dig i kön. Vi hör av oss om en plats blir ledig.\n\n### Hur bokar jag?\nVälj en resa och anmäl dig på resans sida. Du betalar när vi har bekräftat din plats. Anmälan stänger två veckor före avresan.\n'
      },
      tours: {
        name: 'Resor',
        title: 'Resor',
        description:
          'Vandrings- och kajakresor i små grupper, från Höga kusten till skären i Bohuslän.'
      },
      news: {
        name: 'Nyheter',
        heading: 'Nyheter',
        lede: 'Det här händer hos Spår & Skär: nya rutter, tips och anteckningar från leden.'
      },
      about: {
        name: 'Om oss',
        header: 'Om Spår & Skär',
        markdown:
          '## Ett litet företag med mycket lera på kängorna\nSpår & Skär är ett litet företag som arrangerar vandrings- och kajakresor i Sverige. Vi började med en led och en lånad kajak, och vi håller fortfarande i varje resa själva.\n\nVåra guider bor i de områden de leder, på Höga kusten, i Sörmland, Jämtland och Bohuslän. De vet var vinden lägger sig och var utsikten öppnar sig, och det är samma människor du möter första kvällen och sista dagen.\n\n## Så genomför vi en resa\n- Små grupper, så att alla känner guiden vid namn.\n- Minst två guider på vattnet.\n- En rutt som följer vädret, och en plan B för varje dag.\n- Mat som lagas på plats, inte bara packas ned.\n\n## Dit åker vi\nFyra platser, var och en med en bas som vi lärt känna väl: ett boende på Höga kusten, en kajakbas i Sörmlands skärgård, en fjällstuga i Jämtlandsfjällen och ett kajakcenter vid Bohuskusten.\n',
        eyebrow: 'Det här bryr vi oss om',
        heading: 'Långsamt, smått och tryggt',
        items: [
          {
            title: 'Små grupper',
            description:
              'Några få personer, så att alla lär känna varandra och guiden.'
          },
          {
            title: 'Säkerheten först',
            description:
              'Certifierade guider, radio, utrustning för första hjälpen och en plan B för varje dag.'
          },
          {
            title: 'Lokala krafter',
            description:
              'Våra guider bor på de platser vi besöker, och det gör även de som lagar maten åt oss.'
          }
        ]
      },
      contact: {
        name: 'Kontakt',
        header: 'Hör av dig',
        markdown:
          '## Säg hej\nHar du frågor om en resa, utrustningen eller vilken kondition som krävs? Skriv till oss så svarar vi inom två arbetsdagar.\n\n**Spår & Skär**\nStockholm\n\nTelefon: 070-174 06 05\nE-post: showcase@cdwr.io\n',
        intro: '## Skicka ett meddelande till oss'
      },
      privacy: { name: 'Integritet', markdown: privacyMarkdown('sv') }
    },

    posts: [
      {
        title: 'En ny led på Höga kusten',
        content:
          '# En ny led på Höga kusten\nDen här säsongen har vi lagt till en runda som börjar och slutar vid Sältorpet Lodge, så att du kan vandra längs kusten utan att flytta ditt bagage.\n\nRundan är fyra dagar lång, med en stigning varje dag och ett dopp för den som vill. Den ingår i resan Paddla och vandra på Höga kusten.\n'
      },
      {
        title: 'Så packar du för en fjällstugetur',
        content:
          '# Så packar du för en fjällstugetur\nFjällstugorna är enkla, och den bästa packlistan är en kort lista.\n\n## Det här ska ligga i väskan\n- En lakanspåse till sovsäcken och ett varmt lager för kvällarna.\n- Två par strumpor som du kan hålla torra.\n- Ett regnskal, även när prognosen lovar uppehåll.\n- En pannlampa med extra batterier.\n\nResten bär vi: mat, utrustning för första hjälpen och en radio.\n'
      },
      {
        title: 'Din första paddling: det här kan du vänta dig',
        content:
          '# Din första paddling: det här kan du vänta dig\nDe flesta som följer med på Kajakhelg i skärgården har aldrig suttit i en havskajak. Det gör ingenting.\n\nVi börjar i den skyddade viken med en lektion i paddeltag och i hur man tryggt tar sig ur kajaken. Sedan paddlar vi ut tillsammans i den långsammaste båtens takt, och ingen lämnas någonsin efter.\n'
      }
    ],

    footerTagline: 'Vandrings- och kajakresor i Sverige, i små grupper.'
  }
} satisfies Record<Locale, ToursCopy>;

// `kind` is a platform label, and the platform states only hotel and activity
const placeStructure: Record<
  PlaceKey,
  { name: string; kind: 'hotel' | 'activity'; url: string }
> = {
  saltorpet: {
    name: 'Sältorpet Lodge',
    kind: 'hotel',
    url: 'https://example.com/saltorpet-lodge'
  },
  ejdergrundet: {
    name: 'Ejdergrundet Kayak Base',
    kind: 'activity',
    url: 'https://example.com/ejdergrundet-kayak-base'
  },
  lavhojden: {
    name: 'Lavhöjden Cabin',
    kind: 'hotel',
    url: 'https://example.com/lavhojden-cabin'
  },
  sjobodkilen: {
    name: 'Sjöbodkilen Kayak Centre',
    kind: 'activity',
    url: 'https://example.com/sjobodkilen-kayak-centre'
  }
};

type TourStructure = {
  key: TourKey;
  slug: string;
  price: number;
  /** Weeks ahead of today it departs; `null` for the tour that takes no bookings */
  weeks: number | null;
  heroImage: BundledStockMediaFile;
  intent: 'booking' | 'interest';
  /** The place each day stays at, or `null` where it moves on; one per day */
  stops: Array<PlaceKey | null>;
};

const tourStructure: Array<TourStructure> = [
  {
    key: 'trailWeek',
    slug: 'high-coast-trail-week',
    price: 9800,
    weeks: 8,
    heroImage: 'stock-tours-trailweek-ridge.jpg',
    intent: 'booking',
    stops: ['saltorpet', null, null, null, 'saltorpet', null, null]
  },
  {
    key: 'kayakWeekend',
    slug: 'archipelago-kayak-weekend',
    price: 3900,
    weeks: 6,
    heroImage: 'stock-tours-kayakweekend-skerries.jpg',
    intent: 'booking',
    stops: ['ejdergrundet', null, 'ejdergrundet']
  },
  {
    key: 'jamtland',
    slug: 'jamtland-peaks-and-huts',
    price: 11500,
    weeks: 14,
    heroImage: 'stock-tours-jamtland-fellhut.jpg',
    intent: 'booking',
    stops: ['lavhojden', null, null, null, null, 'lavhojden']
  },
  {
    key: 'bohuslan',
    slug: 'bohuslan-coast-paddle',
    price: 7400,
    weeks: 20,
    heroImage: 'stock-tours-bohuslan-granite.jpg',
    intent: 'booking',
    stops: ['sjobodkilen', null, null, null, 'sjobodkilen']
  },
  {
    key: 'paddleAndTrail',
    slug: 'high-coast-paddle-and-trail',
    price: 6200,
    weeks: 27,
    heroImage: 'stock-tours-paddleandtrail-fjord.jpg',
    intent: 'booking',
    stops: ['saltorpet', null, null, null]
  },
  {
    key: 'expedition',
    slug: 'bohuslan-to-norway-sea-kayak-expedition',
    price: 18500,
    weeks: null,
    heroImage: 'stock-tours-expedition-opensea.jpg',
    intent: 'interest',
    stops: ['sjobodkilen', null, null, null, null]
  }
];

const tourDefinitions = (locale: Locale, now: Date): Array<TourDefinition> =>
  tourStructure.map(
    ({ key, slug, price, weeks, heroImage, intent, stops }): TourDefinition => {
      const text: TourCopy = copy[locale].tours[key];

      return {
        title: text.title,
        slug,
        summary: text.summary,
        destination: text.destination,
        duration: text.duration,
        price,
        currency: 'SEK',
        ...(weeks === null ? {} : departure(weeks, now)),
        ...(text.departureNote === undefined
          ? {}
          : { departureNote: text.departureNote }),
        heroImage: { lookupFilename: heroImage },
        intent,
        included: text.included,
        notIncluded: [...copy[locale].notIncluded, ...text.notIncludedExtra],
        itinerary: text.itinerary.map(({ title, description }, day) => {
          const stop = stops[day];

          return {
            ...(stop
              ? { places: [{ lookupName: placeStructure[stop].name }] }
              : {}),
            title,
            description
          };
        }),
        content: text.content
      };
    }
  );

/**
 * One locale of the tours showcase: the structure is written once, here, and
 * the copy comes from `copy[locale]`. What identifies a document (slugs, form
 * titles and field names, place names and kinds, filenames) stays out of the
 * copy, since a translation is matched to its document by it.
 */
const build = (locale: Locale, now: Date): TwinDefinition => {
  const text = copy[locale];
  const { pages } = text;

  return {
    name: 'showcase:tours',
    description:
      'A small travel company with tours, signups and a waiting list',

    forms: [
      {
        title: 'Contact',
        subject: text.contactForm.subject,
        submitLabel: text.contactForm.submitLabel,
        confirmation: text.contactForm.confirmation,
        emailTo: 'showcase@cdwr.io',
        fields: [
          {
            blockType: 'text',
            name: 'name',
            label: text.contactForm.name.label,
            placeholder: text.contactForm.name.placeholder,
            required: true
          },
          {
            blockType: 'email',
            name: 'email',
            label: text.contactForm.email.label,
            placeholder: text.contactForm.email.placeholder,
            required: true
          },
          {
            blockType: 'textarea',
            name: 'message',
            label: text.contactForm.message.label,
            placeholder: text.contactForm.message.placeholder,
            required: true
          }
        ]
      }
    ],

    // The site's images as its own media, with the platform's alt text, so
    // production needs no stock library. Not copy: the same in both locales.
    // Once each, since two places may share a photo
    media: [
      ...new Set([
        HOME_HERO,
        ...tourStructure.map(({ heroImage }) => heroImage),
        ...ABOUT_COLLAGE,
        ...POST_HEROES
      ])
    ].map(stockPhoto),

    // A recipe the studio reopens: pine green on warm stone, kin to a trail map
    customThemes: [
      {
        name: BRAND,
        slug: 'spar-skar',
        recipe: {
          baseFamily: 'stone',
          brandFamily: 'emerald',
          surface: 'flat',
          radius: '0.75rem',
          linkShade: { light: '700', dark: '400' },
          primarySource: 'brand',
          linkSource: 'brand',
          chartSource: 'brand',
          fontBody: 'inter',
          fontHeading: 'inter'
        }
      }
    ],

    places: (Object.keys(placeStructure) as Array<PlaceKey>).map((key) => ({
      ...placeStructure[key],
      note: text.placeNotes[key]
    })),

    // The tours block lists the newest first, and an apply creates them in
    // order: reversed, the home page's three are the nearest departures
    tours: tourDefinitions(locale, now).reverse(),

    pages: [
      {
        name: pages.home.name,
        slug: 'home',
        meta: {
          title: pages.home.metaTitle,
          description: pages.home.metaDescription
        },
        layout: [
          {
            blockType: 'hero',
            badge: BRAND,
            heading: pages.home.heroHeading,
            lede: pages.home.heroLede,
            media: { lookupFilename: HOME_HERO },
            actions: [
              {
                link: {
                  type: 'custom',
                  url: '/tours',
                  label: pages.home.seeTours,
                  newTab: false
                },
                emphasis: 'primary'
              },
              {
                link: {
                  type: 'custom',
                  url: '/about',
                  label: pages.home.aboutUs,
                  newTab: false
                },
                emphasis: 'secondary'
              }
            ]
          },
          {
            blockType: 'tours',
            title: pages.home.toursTitle,
            description: pages.home.toursDescription,
            limit: 3
          },
          {
            blockType: 'callout',
            band: 'subtle',
            showMark: false,
            heading: pages.home.calloutHeading,
            body: pages.home.calloutBody,
            showLink: true,
            link: {
              type: 'custom',
              url: '/contact',
              label: pages.home.calloutLink,
              newTab: false
            }
          },
          {
            blockType: 'content',
            columns: [
              {
                size: 'full',
                richText: { markdown: pages.home.faq }
              }
            ]
          }
        ]
      },
      {
        name: pages.tours.name,
        slug: 'tours',
        layout: [
          {
            blockType: 'tours',
            title: pages.tours.title,
            description: pages.tours.description,
            limit: 12
          }
        ]
      },
      {
        name: pages.news.name,
        slug: 'news',
        layout: [
          {
            blockType: 'hero',
            heading: pages.news.heading,
            lede: pages.news.lede
          },
          {
            blockType: 'posts',
            limit: 10
          }
        ]
      },
      {
        name: pages.about.name,
        slug: 'about',
        header: pages.about.header,
        layout: [
          {
            blockType: 'content',
            columns: [
              {
                size: 'full',
                richText: { markdown: pages.about.markdown }
              }
            ]
          },
          {
            blockType: 'gallery',
            layout: 'collage',
            items: ABOUT_COLLAGE.map((filename, index) => ({
              image: { lookupFilename: filename },
              size: index === 0 ? ('wide' as const) : ('normal' as const)
            }))
          },
          {
            blockType: 'feature-cards',
            eyebrow: pages.about.eyebrow,
            band: 'subtle',
            heading: pages.about.heading,
            columns: '3',
            items: [
              {
                brand: { icon: 'MapIcon', color: 'emerald-600' },
                ...pages.about.items[0]
              },
              {
                brand: { icon: 'ShieldCheckIcon', color: 'sky-600' },
                ...pages.about.items[1]
              },
              {
                brand: { icon: 'HeartIcon', color: 'rose-600' },
                ...pages.about.items[2]
              }
            ]
          }
        ]
      },
      {
        name: pages.contact.name,
        slug: 'contact',
        header: pages.contact.header,
        layout: [
          {
            blockType: 'content',
            columns: [
              {
                size: 'full',
                richText: { markdown: pages.contact.markdown }
              }
            ]
          },
          {
            blockType: 'form',
            form: { lookupTitle: 'Contact' },
            enableIntro: true,
            introContent: {
              markdown: pages.contact.intro
            }
          }
        ]
      },
      {
        name: pages.privacy.name,
        slug: 'privacy',
        layout: [
          {
            blockType: 'content',
            columns: [
              { size: 'full', richText: { markdown: pages.privacy.markdown } }
            ]
          }
        ]
      }
    ],

    // Four items, so the header never overflows into the "Menu" collapse. A
    // label is not localized, so none is set: each item takes its page's name
    navigation: [
      { reference: { relationTo: 'pages', lookupSlug: 'tours' } },
      { reference: { relationTo: 'pages', lookupSlug: 'news' } },
      { reference: { relationTo: 'pages', lookupSlug: 'about' } },
      {
        reference: { relationTo: 'pages', lookupSlug: 'contact' },
        appearance: 'button'
      }
    ],

    // No authors: the tenant has no users, and an author that resolves to nobody
    // is reported as an unresolved reference
    posts: [
      {
        slug: 'a-new-route-on-the-high-coast',
        createdAt: '2026-10-14',
        heroImage: { lookupFilename: POST_HEROES[0] },
        ...text.posts[0]
      },
      {
        slug: 'how-to-pack-for-a-hut-tour',
        createdAt: '2026-11-04',
        heroImage: { lookupFilename: POST_HEROES[1] },
        ...text.posts[1]
      },
      {
        slug: 'your-first-paddle-what-to-expect',
        createdAt: '2026-11-25',
        heroImage: { lookupFilename: POST_HEROES[2] },
        ...text.posts[2]
      }
    ],

    siteSettings: {
      general: {
        appName: BRAND,
        landingPage: { lookupSlug: 'home' },
        icon: showcaseIcon('showcase-tours'),
        chrome: 'flat',
        // One theme, so no switcher, and none of the built-in ones
        themes: [],
        customThemes: [{ lookupSlug: 'spar-skar' }],
        defaultTheme: 'spar-skar',
        colorScheme: 'light'
      },
      footer: {
        variant: 'expanded',
        linkSource: 'navigation',
        tagline: text.footerTagline,
        contact: [
          {
            platform: 'email',
            email: 'showcase@cdwr.io',
            withLabel: true,
            label: 'showcase@cdwr.io'
          },
          {
            platform: 'phone',
            phone: '070-174 06 05',
            withLabel: true,
            label: '070-174 06 05'
          }
        ],
        showCopyright: true,
        copyright: `© {year} ${BRAND}`,
        showVersion: false
      },
      // The privacy page states this period; its legal vars carry the same number
      forms: { retentionDays: 365 },
      legal: {
        privacyPage: { lookupSlug: 'privacy' }
      }
    }
  };
};

/**
 * The tour agency showcase on tours.cdwr.io: a small, fictional company with
 * hiking and kayak tours in Sweden, put back to this definition every night.
 * English, with a Swedish translation.
 *
 * Every person, address and phone number is made up. Phone numbers come from
 * the range Swedish PTS reserves for fiction, and the email address is the
 * showcase sink.
 *
 * Built on each call, so departures are relative to `now`. An apply keeps a
 * tour that exists, so the dates move when the tours are created again, which
 * the nightly reset does every night.
 *
 * Gap by design, until the next showcase tickets: the posts have no authors
 * (the tenant has no users to name).
 */
export const tours = (now: Date = new Date()): SiteDefinition => ({
  ...build('en', now),
  translations: { sv: build('sv', now) }
});
