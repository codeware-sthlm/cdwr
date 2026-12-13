import type { ShowcaseSet } from '../showcase-manifest';

/** Spår & Skär, the hiking and kayak showcase */
export const tours: ShowcaseSet = {
  name: 'tours',
  style:
    'Bright documentary photograph, Swedish coast and fells, clear summer light, fresh Nordic colours, blue sky and water. People only small or seen from behind, never recognisable. No text or signage.',
  shots: [
    {
      name: 'stock-tours-home-hero-skerry-dusk',
      usedBy: 'Home page hero',
      aspectRatio: '16:9',
      prompt:
        'Sea kayaks drawn up on a smooth granite skerry on a calm summer evening, warm low sun, the water still and blue.'
    },
    {
      name: 'stock-tours-trailweek-ridge',
      usedBy: 'High Coast Trail Week, tour hero',
      aspectRatio: '3:2',
      prompt:
        'A footpath along a bare rock ridge on the High Coast in sunshine, hills falling away to a blue bay far below.'
    },
    {
      name: 'stock-tours-kayakweekend-skerries',
      usedBy: 'Archipelago Kayak Weekend, tour hero',
      aspectRatio: '3:2',
      prompt:
        'Two kayaks paddling between low, bare rock islands in a sheltered archipelago, seen from a distance.'
    },
    {
      name: 'stock-tours-jamtland-fellhut',
      usedBy: 'Jämtland Peaks and Huts, tour hero',
      aspectRatio: '3:2',
      prompt:
        'A small wooden mountain hut on open fell above the tree line, a worn trail leading to its door, bare peaks behind.'
    },
    {
      name: 'stock-tours-bohuslan-granite',
      usedBy: 'Bohuslän Coast Paddle, tour hero',
      aspectRatio: '3:2',
      prompt:
        'Rounded pink-grey granite rocks along the Bohuslän coast, a sea kayak gliding past in calm water.'
    },
    {
      name: 'stock-tours-paddleandtrail-fjord',
      usedBy: 'High Coast Paddle and Trail, tour hero',
      aspectRatio: '3:2',
      prompt:
        'A kayak pulled up on a fjord shore with a trail climbing the wooded hillside behind it.'
    },
    {
      name: 'stock-tours-expedition-opensea',
      usedBy: 'Bohuslän to Norway Sea Kayak Expedition, tour hero',
      aspectRatio: '3:2',
      prompt:
        'A lone sea kayak far out on open sunlit water, a distant line of rocky islands on the horizon.'
    },
    {
      name: 'stock-tours-about-group-trail',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'A small group of hikers with daypacks seen from behind, walking in single file along a sunny fell trail.'
    },
    {
      name: 'stock-tours-about-hut-stove',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'A pot on a black cast-iron wood-burning stove inside a bright mountain hut, sunlight through the window, mugs on a plank table.'
    },
    {
      name: 'stock-tours-about-kayak-deck',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'The loaded deck of a sea kayak, dry bags strapped under bungee cords, water close on both sides.'
    },
    {
      name: 'stock-tours-about-boots-jetty',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'A pair of hiking boots set side by side on the sunlit planks of a wooden jetty, clear water below.'
    },
    {
      name: 'stock-tours-news-newloop',
      usedBy: 'News post: A new route on the High Coast',
      aspectRatio: '3:2',
      prompt:
        'A trail looping through pine forest and over bare rock towards a bay on the High Coast, early light.'
    },
    {
      name: 'stock-tours-news-packing',
      usedBy: 'News post: How to pack for a hut tour',
      aspectRatio: '3:2',
      prompt:
        'Hiking gear laid out neatly side by side on a light wooden floor in daylight, seen from above: a folded rain jacket, a headlamp, a pair of wool socks and a small rucksack.'
    },
    {
      name: 'stock-tours-news-firstpaddle',
      usedBy: 'News post: Your first paddle',
      aspectRatio: '3:2',
      prompt:
        'Adult beginner paddlers in life jackets, seen from behind, sitting in kayaks in a sheltered sunny bay near the shore.'
    }
  ]
};
