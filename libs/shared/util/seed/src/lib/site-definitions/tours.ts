import type { SiteDefinition, TourDefinition } from '../site-definition';

import { toursPrivacyMarkdown } from './tours-legal';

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

const commonNotIncluded = ['Travel to and from the meeting point', 'Insurance'];

const tourDefinitions = (now: Date): Array<TourDefinition> => [
  {
    title: 'High Coast Trail Week',
    slug: 'high-coast-trail-week',
    summary:
      'Seven days on the Kuststigen footpath, from hill-top views to quiet bays, sleeping in the same lodge every night.',
    destination: 'Höga kusten, Sweden',
    duration: '7 days',
    price: 9800,
    currency: 'SEK',
    ...departure(8, now),
    heroImage: { lookupFilename: 'stock-rollinghills-2.jpg' },
    intent: 'booking',
    included: [
      'Six nights at Havsvik Lodge, full board',
      'Packed lunch on every trail day',
      'Luggage transport between the lodge and the trailheads',
      'A local guide throughout'
    ],
    notIncluded: commonNotIncluded,
    itinerary: [
      {
        places: [{ lookupName: 'Havsvik Lodge' }],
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
        places: [{ lookupName: 'Havsvik Lodge' }],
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
  {
    title: 'Archipelago Kayak Weekend',
    slug: 'archipelago-kayak-weekend',
    summary:
      'Three days between the islands of the Sörmland archipelago, with a camp on a bare rock island and no experience needed.',
    destination: "Sörmland's archipelago, Sweden",
    duration: '3 days',
    price: 3900,
    currency: 'SEK',
    ...departure(6, now),
    heroImage: { lookupFilename: 'stock-rivervalley-2.jpg' },
    intent: 'booking',
    included: [
      'Kayak, paddle, spray skirt and life jacket',
      'Two nights, one in a bunk house and one in a tent',
      'All meals, cooked on the island',
      'Two guides on the water'
    ],
    notIncluded: commonNotIncluded,
    itinerary: [
      {
        places: [{ lookupName: 'Stenholmen Kayak Base' }],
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
        places: [{ lookupName: 'Stenholmen Kayak Base' }],
        title: 'Back to the base',
        description:
          'A calm paddle home with the wind behind you, then a hot shower and a late coffee before everyone heads off.'
      }
    ],
    content:
      '## Who it is for\nFirst-timers and anyone who has paddled a few times. We choose the route on the morning, by the wind, so the weekend always fits the group.\n\n## Good to know\nYou need to be able to swim. Bring warm layers even on a good forecast: the water keeps the air cool at night.\n'
  },
  {
    title: 'Jämtland Peaks and Huts',
    slug: 'jamtland-peaks-and-huts',
    summary:
      'Six days above the tree line in the Jämtland mountains, hut to hut with a guide who knows every ridge.',
    destination: 'Jämtland mountains, Sweden',
    duration: '6 days',
    price: 11500,
    currency: 'SEK',
    ...departure(14, now),
    heroImage: { lookupFilename: 'stock-hut-2.jpg' },
    intent: 'booking',
    included: [
      'Five nights in mountain huts and at Björnbacken Cabin',
      'Breakfast and dinner every day, trail lunches',
      'A certified mountain guide',
      'Emergency radio and first-aid kit'
    ],
    notIncluded: [
      'Travel to and from the meeting point',
      'Insurance',
      'Sleeping bag liner (can be rented)'
    ],
    itinerary: [
      {
        places: [{ lookupName: 'Björnbacken Cabin' }],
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
        places: [{ lookupName: 'Björnbacken Cabin' }],
        title: 'Down to the cabin',
        description:
          'The final descent, a sauna and a farewell dinner at the cabin.'
      }
    ],
    content:
      '## What to expect\nDays are five to eight hours on foot, over rock and open ground. The huts are simple: bunks, a stove and a shared kitchen.\n\n## Good to know\nGroups are small, since the huts are. Weather in the mountains changes fast, and we change the route when it does.\n'
  },
  {
    title: 'Bohuslän Coast Paddle',
    slug: 'bohuslan-coast-paddle',
    summary:
      'Five days along the granite coast of Bohuslän, paddling between fjord, skerries and fishing harbours.',
    destination: 'Bohuslän, Sweden',
    duration: '5 days',
    price: 7400,
    currency: 'SEK',
    ...departure(20, now),
    heroImage: { lookupFilename: 'stock-rivervalley-1.jpg' },
    intent: 'booking',
    included: [
      'Sea kayak, paddle, spray skirt and life jacket',
      'Four nights in cabins at the kayak base and in harbour hostels',
      'Breakfast and dinner every day',
      'Two guides and a support boat'
    ],
    notIncluded: commonNotIncluded,
    itinerary: [
      {
        places: [{ lookupName: 'Klippan Kayak Centre' }],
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
        places: [{ lookupName: 'Klippan Kayak Centre' }],
        title: 'Home to the base',
        description: 'A last easy paddle home and a farewell dinner.'
      }
    ],
    content:
      '## About the paddling\nDays are 12 to 18 km. Sea conditions decide the route, and the guides are happy to shorten a day if the group wants it.\n\n## Good to know\nYou should have paddled before and be comfortable in a loaded sea kayak. The support boat carries your luggage between stops.\n'
  },
  {
    title: 'High Coast Paddle and Trail',
    slug: 'high-coast-paddle-and-trail',
    summary:
      'Four days that mix the two: paddle the fjord in the morning, walk to the summit in the afternoon.',
    destination: 'Höga kusten, Sweden',
    duration: '4 days',
    price: 6200,
    currency: 'SEK',
    ...departure(27, now),
    heroImage: { lookupFilename: 'stock-terraces-2.jpg' },
    intent: 'booking',
    included: [
      'Three nights at Havsvik Lodge, full board',
      'Kayak, paddle, spray skirt and life jacket',
      'Packed lunch on every day',
      'A guide for the walking and a guide for the paddling'
    ],
    notIncluded: commonNotIncluded,
    itinerary: [
      {
        places: [{ lookupName: 'Havsvik Lodge' }],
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
  {
    title: 'Bohuslän to Norway Sea Kayak Expedition',
    slug: 'bohuslan-to-norway-sea-kayak-expedition',
    summary:
      'Ten days of sea kayaking from the Swedish skerries across the border to the Norwegian fjords. Register your interest and we will write when the route opens.',
    destination: 'Bohuslän, Sweden, and southern Norway',
    duration: '10 days',
    price: 18500,
    currency: 'SEK',
    departureNote: 'Dates to be confirmed, register your interest',
    heroImage: { lookupFilename: 'stock-village-3.jpg' },
    intent: 'interest',
    included: [
      'Nine nights, in cabins, hostels and tents',
      'All meals',
      'Sea kayak, paddle, spray skirt and life jacket',
      'Two guides and a support boat'
    ],
    notIncluded: [
      'Travel to and from the meeting point',
      'Insurance',
      'Passport (required to cross the border)'
    ],
    itinerary: [
      {
        places: [{ lookupName: 'Klippan Kayak Centre' }],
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
];

/**
 * The tour agency showcase on tours.cdwr.io: a small, fictional company with
 * hiking and kayak tours in Sweden, put back to this definition every night.
 *
 * Every person, address and phone number is made up. Phone numbers come from
 * the range Swedish PTS reserves for fiction, and the email address is the
 * showcase sink.
 *
 * Built on each call, so departures are relative to `now`. An apply keeps a
 * tour that exists, so the dates move when the tours are created again, which
 * the nightly reset does every night.
 *
 * Gaps by design, until the next showcase tickets: the pages carry no gallery
 * (a page's media must be tenant media, and the stock library is only
 * reachable as a tour's hero image), and the posts have no authors (the tenant
 * has no users to name).
 */
export const tours = (now: Date = new Date()): SiteDefinition => ({
  name: 'showcase:tours',
  description: 'A small travel company with tours, signups and a waiting list',

  forms: [
    {
      title: 'Contact',
      subject: 'New message from {{email}} at Ripa & Paddel',
      submitLabel: 'Send message',
      confirmation: 'Thank you! We will answer within two working days.',
      emailTo: 'showcase@cdwr.io',
      fields: [
        {
          blockType: 'text',
          name: 'name',
          label: 'Your name',
          placeholder: 'Anna Example',
          required: true
        },
        {
          blockType: 'email',
          name: 'email',
          label: 'Your email',
          placeholder: 'you@example.com',
          required: true
        },
        {
          blockType: 'textarea',
          name: 'message',
          label: 'How can we help?',
          placeholder: 'Which tour are you thinking about?',
          required: true
        }
      ]
    }
  ],

  // A recipe the studio reopens: pine green on warm stone, kin to a trail map
  customThemes: [
    {
      name: 'Ripa & Paddel',
      slug: 'ripa-paddel',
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

  // `kind` is a platform label, and the platform states only hotel and activity
  places: [
    {
      name: 'Havsvik Lodge',
      kind: 'hotel',
      url: 'https://example.com/havsvik-lodge',
      note: 'A timber lodge with a sauna, eight minutes from the High Coast trail.'
    },
    {
      name: 'Stenholmen Kayak Base',
      kind: 'activity',
      url: 'https://example.com/stenholmen-kayak-base',
      note: 'Our base on the Sörmland coast: boats, a bunk house and a sheltered bay for the first lesson.'
    },
    {
      name: 'Björnbacken Cabin',
      kind: 'hotel',
      url: 'https://example.com/bjornbacken-cabin',
      note: 'A mountain cabin at the foot of the Jämtland fells, with a wood-fired sauna.'
    },
    {
      name: 'Klippan Kayak Centre',
      kind: 'activity',
      url: 'https://example.com/klippan-kayak-centre',
      note: 'A kayak centre on the Bohuslän coast, with sea kayaks for every size of paddler.'
    }
  ],

  // The tours block lists the newest first, and an apply creates them in
  // order: reversed, the home page's three are the nearest departures
  tours: tourDefinitions(now).reverse(),

  pages: [
    {
      name: 'Home',
      slug: 'home',
      meta: {
        title: 'Hiking and kayak tours in Sweden',
        description:
          'Ripa & Paddel runs small-group hiking and kayak tours on the High Coast, in the Sörmland archipelago, the Jämtland mountains and Bohuslän.'
      },
      layout: [
        {
          blockType: 'hero',
          badge: 'Ripa & Paddel',
          heading: 'Hike the ridges. Paddle the coast.',
          lede: 'Small-group hiking and kayak tours in Sweden, led by guides who live where we go. Pick a trail or a coastline and join the next departure.',
          actions: [
            {
              link: {
                type: 'custom',
                url: '/tours',
                label: 'See the tours',
                newTab: false
              },
              emphasis: 'primary'
            },
            {
              link: {
                type: 'custom',
                url: '/about',
                label: 'About us',
                newTab: false
              },
              emphasis: 'secondary'
            }
          ]
        },
        {
          blockType: 'tours',
          title: 'Next departures',
          description:
            'Three trips with places left. Every one is small, guided and sets off on a Monday.',
          limit: 3
        },
        {
          blockType: 'callout',
          band: 'subtle',
          showMark: false,
          heading: 'Not sure which tour fits?',
          body: 'Tell us how much you walk or paddle, and what you would like to see. We will suggest a tour that suits you.',
          showLink: true,
          link: {
            type: 'custom',
            url: '/contact',
            label: 'Ask us',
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
                  '## Questions we often get\n\n### Do I need to be fit?\nYou need to be comfortable on your feet for the walking tours and in a boat for the paddling ones. Each tour page says how many hours a day to expect.\n\n### Can I come alone?\nYes. Most groups are a mix of people who came alone and people who came together, and the guides make sure nobody is left out.\n\n### What if the weather is bad?\nWe change the route, not the standard. A guide who knows the area picks the safest option for the day, and cancels a day only when it is not safe to go out.\n\n### What happens if a tour is full?\nYou can join the waiting list. We write to you if a place opens up.\n\n### How do I book?\nPick a tour and sign up on its page. You pay after we have confirmed your place. Signups close two weeks before the departure.\n'
              }
            }
          ]
        }
      ]
    },
    {
      name: 'Tours',
      slug: 'tours',
      layout: [
        {
          blockType: 'tours',
          title: 'Tours',
          description:
            'Hiking and kayak tours in small groups, from the High Coast to the Bohuslän skerries.',
          limit: 12
        }
      ]
    },
    {
      name: 'News',
      slug: 'news',
      layout: [
        {
          blockType: 'hero',
          heading: 'News',
          lede: 'What is happening at Ripa & Paddel: new routes, tips and notes from the trail.'
        },
        {
          blockType: 'posts',
          limit: 10
        }
      ]
    },
    {
      name: 'About',
      slug: 'about',
      header: 'About Ripa & Paddel',
      layout: [
        {
          blockType: 'content',
          columns: [
            {
              size: 'full',
              richText: {
                markdown:
                  '## A small agency with a lot of mud on its boots\nRipa & Paddel is a small agency for hiking and kayak tours in Sweden. We started with one trail and one borrowed kayak, and we still run every tour ourselves.\n\nOur guides live in the areas they lead, in Höga kusten, Sörmland, Jämtland and Bohuslän. They know where the wind drops and where the view opens, and they are the same people you meet on the first evening and on the last.\n\n## How we run a tour\n- Small groups, so everyone knows the guide by name.\n- At least two guides on the water.\n- A route that follows the weather, and a plan B for every day.\n- Food that is cooked, not just packed.\n\n## Where we go\nFour places, each with a base we have come to know well: a lodge on the High Coast, a kayak base in the Sörmland archipelago, a cabin in the Jämtland mountains and a kayak centre on the Bohuslän coast.\n'
              }
            }
          ]
        },
        {
          blockType: 'feature-cards',
          eyebrow: 'What we care about',
          band: 'subtle',
          heading: 'Slow, small and safe',
          columns: '3',
          items: [
            {
              brand: { icon: 'MapIcon', color: 'emerald-600' },
              title: 'Small groups',
              description:
                'A handful of people, so everyone gets to know each other and the guide.'
            },
            {
              brand: { icon: 'ShieldCheckIcon', color: 'sky-600' },
              title: 'Safety first',
              description:
                'Certified guides, radios, first-aid kits and a plan B for every day.'
            },
            {
              brand: { icon: 'HeartIcon', color: 'rose-600' },
              title: 'Local people',
              description:
                'Our guides live in the places we visit, and so do the people who cook for us.'
            }
          ]
        }
      ]
    },
    {
      name: 'Contact',
      slug: 'contact',
      header: 'Get in touch',
      layout: [
        {
          blockType: 'content',
          columns: [
            {
              size: 'full',
              richText: {
                markdown:
                  '## Say hello\nQuestions about a tour, the gear or the fitness you need? Write to us and we will answer within two working days.\n\n**Ripa & Paddel**\nTallbacksstigen 9\n111 11 Stockholm\n\nPhone: 070-174 06 05\nEmail: showcase@cdwr.io\n'
              }
            }
          ]
        },
        {
          blockType: 'form',
          form: { lookupTitle: 'Contact' },
          enableIntro: true,
          introContent: {
            markdown: '## Send us a message'
          }
        }
      ]
    },
    {
      name: 'Privacy',
      slug: 'privacy',
      layout: [
        {
          blockType: 'content',
          columns: [
            { size: 'full', richText: { markdown: toursPrivacyMarkdown } }
          ]
        }
      ]
    }
  ],

  // Four items, so the header never overflows into the "Menu" collapse
  navigation: [
    { reference: { relationTo: 'pages', lookupSlug: 'tours' } },
    {
      reference: { relationTo: 'pages', lookupSlug: 'news' },
      label: 'News'
    },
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
      title: 'A new route on the High Coast',
      slug: 'a-new-route-on-the-high-coast',
      createdAt: '2026-10-14',
      content:
        '# A new route on the High Coast\nThis season we have added a loop that starts and ends at Havsvik Lodge, so you can walk the coast without moving your luggage.\n\nThe loop is four days, with a climb each day and a swim for those who want one. It is part of the High Coast Paddle and Trail tour.\n'
    },
    {
      title: 'How to pack for a hut tour',
      slug: 'how-to-pack-for-a-hut-tour',
      createdAt: '2026-11-04',
      content:
        '# How to pack for a hut tour\nThe mountain huts are simple, and the best packing list is a short one.\n\n## What goes in the bag\n- A sleeping bag liner and a warm layer for the evenings.\n- Two pairs of socks you can keep dry.\n- A rain jacket, even when the forecast is clear.\n- A headlamp with spare batteries.\n\nWe carry the rest: food, a first-aid kit and a radio.\n'
    },
    {
      title: 'Your first paddle: what to expect',
      slug: 'your-first-paddle-what-to-expect',
      createdAt: '2026-11-25',
      content:
        '# Your first paddle: what to expect\nMost people who join the Archipelago Kayak Weekend have never sat in a sea kayak. That is fine.\n\nWe start in the sheltered bay with a lesson in strokes and a safe exit. Then we paddle out together at the pace of the slowest boat, and nobody is ever left behind.\n'
    }
  ],

  siteSettings: {
    general: {
      appName: 'Ripa & Paddel',
      landingPage: { lookupSlug: 'home' },
      chrome: 'flat',
      // One theme, so no switcher, and none of the built-in ones
      themes: [],
      customThemes: [{ lookupSlug: 'ripa-paddel' }],
      defaultTheme: 'ripa-paddel',
      colorScheme: 'light'
    },
    footer: {
      variant: 'expanded',
      linkSource: 'navigation',
      tagline: 'Hiking and kayak tours in Sweden, in small groups.',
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
      copyright: '© {year} Ripa & Paddel',
      showVersion: false
    },
    // The privacy page states this period; its legal vars carry the same number
    forms: { retentionDays: 365 },
    legal: {
      privacyPage: { lookupSlug: 'privacy' }
    }
  }
});

// For `cdwr tenant apply-site --definition` and `snapshot`, which load the
// module once per run and read an object
export default tours();
