import type { PostDefinition } from '@codeware/shared/util/seed';

import { daysAgo } from './showcase-helpers';

const routes = [{ lookupSlug: 'routes' }];
const gear = [{ lookupSlug: 'gear' }];
const notes = [{ lookupSlug: 'notes' }];

/**
 * The twelve posts of Slow Miles, newest first, dated back across the last
 * year relative to `now`.
 *
 * The walks are fictional. So is the walker, who writes in the first person.
 */
export const blogPosts = (now: Date): Array<PostDefinition> => [
  {
    title: 'The first frost on the ridge',
    slug: 'first-frost-on-the-ridge',
    heroImage: { lookupFilename: 'stock-blog-post-frost.jpg' },
    categories: notes,
    createdAt: daysAgo(now, 6),
    meta: {
      title: 'The first frost on the ridge',
      description:
        'An early start, a white ridge and a reminder of why I walk in the cold months.'
    },
    content: `I left the car at half past six, with the thermometer on the dashboard showing minus two and the sky just beginning to pale. The first frost always surprises me. Yesterday the ridge was green and ordinary, and this morning every blade of grass stood stiff and white.

## Walking in the cold

Cold weather asks for a slower start. I do not hurry the first kilometre, because a body that is still waking up sweats quickly and then freezes the moment it stops. Ten minutes in, I open the jacket a little and let the warmth settle.

What I like best about this season is how far you can see. The leaves are down, the haze of summer is gone, and the ridge opens up into long, clean lines.

> The cold takes away everything you do not need, and leaves the walk.

## What I carry in December

- A thin wool layer that I never take off
- A windproof shell, folded small
- A flask of tea, wrapped in a sock
- Gloves, and a second pair in the bottom of the pack

By ten the frost had burned off the south-facing slope, and the last of it lingered in the shadow of the pines. I sat on a stone with the tea and watched it go.
`
  },
  {
    title: 'What I learned from a week without a map',
    slug: 'a-week-without-a-map',
    heroImage: { lookupFilename: 'stock-blog-post-nomap.jpg' },
    categories: notes,
    createdAt: daysAgo(now, 27),
    meta: {
      title: 'What I learned from a week without a map',
      description:
        'Seven days on marked trails with only waymarks to follow, and what it did to the way I look at a landscape.'
    },
    content: `For a week in the autumn I left the map in the drawer. The trail was well marked, the weather was kind, and I wanted to see what happens when you walk by looking instead of by checking.

## The first two days

The first two days were uneasy. I kept reaching for the pocket where the map should have been, the way you reach for a phone that is not there. I walked a little faster than I wanted to, as if the route might run out.

## Then it changed

On the third morning something settled. I started to notice the landscape itself: which way the stream ran, where the land fell away, how the paint marks on the trees always sat at the height of a tired eye.

One afternoon I stopped at a dry stone wall above the vineyards and watched the river make its long loop below. Without a map I understood the valley better than I ever had with one: where it opened, where it narrowed, which way the water was going.

Some things I took home from the week:

1. A route is easier to remember when you have had to read it with your eyes
2. Waymarks are small acts of kindness by people you will never meet
3. Getting a little lost costs less than I feared, and gives more than I expected

> Not knowing exactly where you are is not the same as being lost.

I would not do it in poor weather or on unmarked ground. But as an experiment on a familiar kind of trail, I recommend it warmly.
`
  },
  {
    title: 'Three days along the lake shore',
    slug: 'three-days-along-the-lake-shore',
    heroImage: { lookupFilename: 'stock-blog-post-lakeshore.jpg' },
    categories: routes,
    createdAt: daysAgo(now, 52),
    meta: {
      title: 'Three days along the lake shore',
      description:
        'A gentle three-day route around a long lake, with the stages, the stops and the one climb worth doing.'
    },
    content: `This is the route I recommend to anyone who says they would like to start walking, but does not know where. It follows a long lake for three days, never climbs far and passes a village at the end of every stage.

## Day one: the quiet side

Roughly eighteen kilometres on soft forest paths. The water is on your left for most of it, and you hear it long before you see it. There is a small beach at the halfway point, good for lunch and for taking your boots off.

## Day two: the climb

The only real climb of the trip comes after the second bridge. It is about an hour up, and the view from the top is the reason to do the whole route. On a clear day you can see the lake end to end.

## Day three: the long way home

The last stage is the easiest, along an old railway embankment that is now a gravel path. It is flat enough that you can talk the whole way.

### Good to know

- Book the village rooms early in summer
- The ferry across the narrows runs twice a day, so plan around it
- Water is easy to find, but not always safe to drink untreated

If you do one walk from this site, make it this one.
`
  },
  {
    title: 'Choosing boots you can forget about',
    slug: 'choosing-boots-you-can-forget',
    heroImage: { lookupFilename: 'stock-blog-post-boots.jpg' },
    categories: gear,
    createdAt: daysAgo(now, 80),
    meta: {
      title: 'Choosing boots you can forget about',
      description:
        'How to pick walking boots that disappear on the trail, and the fitting mistakes that cost the most blisters.'
    },
    content: `The best compliment a pair of boots can get is that you stopped thinking about them. After many years and more blisters than I care to count, here is how I choose.

## Fit first, features later

Go to the shop in the afternoon, when your feet are at their largest, and bring the socks you actually walk in. Stand on a slope if the shop has one. Your toes should not touch the front when you walk downhill.

## Stiffness

A stiffer boot carries a heavy pack better and is kinder on rough ground. A softer boot feels better on gentle paths and in warm weather. Most people who walk long and slowly are happiest somewhere in the middle.

> A boot that feels almost right in the shop will feel wrong by the second day.

## What I check, in order

1. Heel lift: it should be a few millimetres at most
2. Width across the ball of the foot
3. Room for a thumb's width in front of the toes
4. How the tongue sits when the laces are tight

## Break them in

Wear them around the house, then to the shops, then on a long walk close to home. Do not set out on a week's trip in a new pair.
`
  },
  {
    title: "A morning on the old drovers' road",
    slug: 'morning-on-the-drovers-road',
    heroImage: { lookupFilename: 'stock-blog-post-drovers.jpg' },
    categories: routes,
    createdAt: daysAgo(now, 105),
    meta: {
      title: "A morning on the old drovers' road",
      description:
        'A short loop on an old cattle track between two villages, best walked early and in good company.'
    },
    content: `Not every walk has to be long. This loop takes about three hours, starts and ends in the same village and follows an old track that cattle were once driven along to the summer pastures.

## The track

You can still see where the road was sunk into the hillside by centuries of hooves. In places it is a metre below the field on either side, with stone walls on top and ferns growing out of them.

## The villages

The first village has a small church and a bench that is, in my opinion, the best-placed bench in the region. Between the two the track runs along a few vineyards, and the red tiled roofs of the second village show through the vine leaves long before you reach it. It has a bakery that opens at seven, which settles the question of when to start.

> A walk with a bakery at the halfway point is already a good walk.

## Practical notes

- The distance is about eleven kilometres
- There is one short steep section, with a rope for wet days
- Dogs are welcome, but the pastures may have animals

Take your time. The point of an old road is that it was never in a hurry.
`
  },
  {
    title: 'The pack I carry, and what I leave at home',
    slug: 'the-pack-i-carry',
    heroImage: { lookupFilename: 'stock-blog-post-pack.jpg' },
    categories: gear,
    createdAt: daysAgo(now, 133),
    meta: {
      title: 'The pack I carry, and what I leave at home',
      description:
        'An honest list of what goes in the pack for a multi-day walk, and the things I stopped bringing.'
    },
    content: `Every few years I empty the pack on the floor and ask of each item: did I use it? The answer is often no. This is where I have ended up for walks of three to five days in summer.

## What is always there

- Shelter, sleeping bag and mat, kept in a dry bag
- One spare set of clothes for the evening, never worn while walking
- A small first-aid kit with plasters, tape and a needle
- A headlamp, a knife and a lighter
- Food for one day more than planned

## What I stopped bringing

A second pair of boots. A book that weighed half a kilo. Three kinds of snacks, when one kind I like would do. A camera, since the phone is good enough and the walk is better when I am not composing it.

> A light pack is not made by buying lighter things. It is made by leaving things behind.

## The weight check

Before leaving I lift the pack and walk once around the garden. If I would not want to carry it up a hill, something comes out. It is almost always the thing I packed in case.
`
  },
  {
    title: 'Walking alone: the first night',
    slug: 'walking-alone-the-first-night',
    heroImage: { lookupFilename: 'stock-blog-post-firstnight.jpg' },
    categories: notes,
    createdAt: daysAgo(now, 160),
    meta: {
      title: 'Walking alone: the first night',
      description:
        'On the particular quiet of the first night out alone, and how it passes.'
    },
    content: `The first night alone in a tent is the hardest. Not because anything happens, but because you hear everything. A branch, a bird, your own breath.

## The long evening

I had walked twenty kilometres and was tired in the good way. I pitched the tent beside a small stone hut among the vines, above a wide plain, the kind that stands empty between harvests. I cooked, ate, washed up and was in the sleeping bag by eight, with a long, light summer evening still going on outside.

## Sounds

Somewhere near midnight I woke to a rustling. I lay still and listened to it go round the tent. In the morning there were small prints in the dew: a hedgehog, on its own business.

## It gets easier

By the second night I slept like a stone. By the third I was talking to the birds. If you are thinking about walking alone for the first time, my advice is to start with a shelter hut, where a stove and a door make the first night easier.

> Solitude is not the absence of company. It is the presence of everything else.

I would do it again tomorrow.
`
  },
  {
    title: 'A short guide to waterproof layers',
    slug: 'a-short-guide-to-waterproof-layers',
    heroImage: { lookupFilename: 'stock-blog-post-waterproofs.jpg' },
    categories: gear,
    createdAt: daysAgo(now, 190),
    meta: {
      title: 'A short guide to waterproof layers',
      description:
        'What a waterproof layer can and cannot do, and how to dress so that rain is an inconvenience and not a problem.'
    },
    content: `Rain is rarely the problem. Being wet and cold at the same time is the problem, and it usually comes from sweat as much as from the sky.

## The three layers

1. **Next to the skin**: wool or a synthetic that moves moisture away
2. **Middle**: a fleece or light down for warmth, taken off when you climb
3. **Outside**: a shell that stops wind and rain

## Ventilate

The best shell in the world will not keep you dry if you wear it zipped to the chin on a climb. Open the pit zips, push the hood back and accept a little rain on the head. Warmth is easier to add than moisture is to remove.

## Looking after it

- Wash the shell, a few times a season; dirt ruins the membrane
- Re-proof the outer fabric when water stops beading
- Dry it fully before packing it away

> There is no bad weather, only a jacket that is in the wrong place.

Carry the shell on top of the pack, where you can reach it without stopping.
`
  },
  {
    title: 'The forest road to the northern lakes',
    slug: 'forest-road-to-the-northern-lakes',
    heroImage: { lookupFilename: 'stock-blog-post-forestroad.jpg' },
    categories: routes,
    createdAt: daysAgo(now, 224),
    meta: {
      title: 'The forest road to the northern lakes',
      description:
        'A five-day walk on forest roads and trails to a chain of small lakes, with a stage by stage account.'
    },
    content: `This is a longer walk, five days and about a hundred kilometres, from a small station in the south to a chain of lakes in the north. Most of it follows forest roads, which means easy ground and long, steady days.

## The stages

### Days one and two

Mostly spruce forest, with the first lake on the afternoon of day two. A shelter hut stands on the shore with room for six.

### Day three

The longest stage, twenty-six kilometres, and the most open. Plan for an early start, and fill every bottle at the stream before the bog.

### Days four and five

The lakes, one after the other, each a little smaller than the last. The trail rises and falls between them, and the last evening is spent at a campsite with a sauna that can be booked at the nearby farm.

## Notes

- Mosquitoes are bad in early summer; go in late August if you can
- Berries are ripe from mid-July, and a good reason to walk slowly
- Mobile coverage disappears on day three

I walked it in September, and I would walk it again in the same week.
`
  },
  {
    title: 'Why I keep a notebook on the trail',
    slug: 'why-i-keep-a-notebook',
    heroImage: { lookupFilename: 'stock-blog-post-notebook.jpg' },
    categories: notes,
    createdAt: daysAgo(now, 258),
    meta: {
      title: 'Why I keep a notebook on the trail',
      description:
        'A small paper notebook, a short pencil and what they do for a long walk.'
    },
    content: `In the top pocket of the pack there is a small notebook with a pencil tied to it. It weighs almost nothing, and it has changed how I remember walks.

## What goes in it

Not much. The date, the weather, where I slept, and one sentence about the day. Sometimes a list of the birds. Sometimes only the word *tired*.

## What it gives back

Months later, the sentence is enough. I read *the larch smelled of rain* and I am back on the slope, boots wet, three kilometres from anywhere.

> A walk you have not written down is a walk you will half remember.

## A few rules

- Write it in the evening, not while walking
- Keep it short; a long entry becomes a chore
- Never reread it on the trail

The notebooks are stacked on a shelf at home. They are not good writing. They are the most valuable things I own.
`
  },
  {
    title: 'Spring on the coastal path',
    slug: 'spring-on-the-coastal-path',
    heroImage: { lookupFilename: 'stock-blog-post-coastalpath.jpg' },
    categories: routes,
    createdAt: daysAgo(now, 296),
    meta: {
      title: 'Spring on the coastal path',
      description:
        'A two-day walk along a coastal path in early spring, when the paths are quiet and the light is long.'
    },
    content: `The coastal path in early spring belongs to the few who go. The cafes are closed, the ferries run on their winter timetable and the wind has not yet decided what it wants.

## What to expect

The path is mostly a narrow track above the shore, with a few sections over bare rock where the waymarks are painted on the stone itself. It rises and falls all the time, so the distance on the map says less than it should.

## Day one

Twelve kilometres from the harbour to a headland, with an old lighthouse on the point. A small guesthouse nearby opens for the weekend in April and is worth the telephone call.

## Day two

The return along the inner path, through low pine woods and across a field of anemones. In the second week of April they were out in thousands.

> Early spring is the season when the landscape is most itself.

Pack for four seasons. The morning can be minus two and the afternoon feel like summer.
`
  },
  {
    title: 'Beginning again: a year of walking',
    slug: 'beginning-again-a-year-of-walking',
    heroImage: { lookupFilename: 'stock-blog-post-beginagain.jpg' },
    categories: notes,
    createdAt: daysAgo(now, 337),
    meta: {
      title: 'Beginning again: a year of walking',
      description:
        'Why this site exists: a year of walks, a promise to write them down and the one rule I made for myself.'
    },
    content: `A year ago I made a small promise: to walk somewhere every week, and to write down what I saw. This is the first post, and also the reason for all that follow.

## Why walking

I did not take up walking for my health, though it has helped. I started because I noticed that my best ideas, my calmest days and my clearest thinking all happened on foot. The rest of the time, I was looking at screens. The first walk I wrote down climbed the steep terraced vineyards above the town where I live, and I came home with the feeling that I had been somewhere.

## The rule

One rule keeps it going: **a walk is only a walk if I do not hurry.** No records, no distance targets, no counting steps. If I get there late, I got there.

## What you will find here

- **Routes**: walks I have done, with enough detail to follow them
- **Gear**: what I carry, what I have stopped carrying and why
- **Notes**: shorter, quieter pieces about the walking itself

> The long way is rarely the wrong way.

Thank you for reading. Put the kettle on, and sit down for the first of many.
`
  }
];
