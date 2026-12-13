import type { ShowcaseSet } from '../showcase-manifest';

/** Salong Lövnäsby, the hair salon showcase */
export const salon: ShowcaseSet = {
  name: 'salon',
  style:
    "Warm interior photograph of a hair salon in an old shoemaker's workshop, soft window daylight, wood and brass. No faces, no text or labels.",
  shots: [
    {
      name: 'salon-home-hero-workshop',
      usedBy: 'Home page hero',
      aspectRatio: '16:9',
      prompt:
        "An old shoemaker's workshop turned hair salon, tall windows along one wall, two leather styling chairs facing mirrors, an empty room."
    },
    {
      name: 'salon-service-cuts',
      usedBy: 'Services page, cuts section',
      aspectRatio: '3:2',
      prompt:
        'Close-up of a pair of scissors and a comb lying on a wooden counter beside a few cut locks of brown hair, shallow focus.'
    },
    {
      name: 'salon-service-colour',
      usedBy: 'Services page, colour section',
      aspectRatio: '3:2',
      prompt:
        'Close-up of a black colour bowl with a tint brush resting in it and a stack of folded foil sheets beside it, on a wooden trolley.'
    },
    {
      name: 'salon-service-barber',
      usedBy: 'Services page, beards and occasions section',
      aspectRatio: '3:2',
      prompt:
        'Close-up of the armrest of a leather barber chair with a rolled white towel on it, a brass-handled straight razor on a shelf beside it.'
    },
    {
      name: 'salon-about-ceiling',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'The high ceiling of the old workshop, painted wooden beams and a brass pendant lamp, seen from below.'
    },
    {
      name: 'salon-about-basins',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'A row of white wash basins along a tiled wall, brass taps and folded towels, empty.'
    },
    {
      name: 'salon-about-workbench',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'Close-up of a worn wooden workbench left from the old shoemaker, now holding brushes, combs and a jar of clips.'
    },
    {
      name: 'salon-about-window-square',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'A large old wooden-framed window seen from inside, a small cobbled town square clearly visible outside, an empty chair in the foreground.'
    },
    {
      name: 'salon-news-thursdays',
      usedBy: 'News post: Open until 20 on Thursdays',
      aspectRatio: '3:2',
      prompt:
        'The high-ceilinged salon in evening light, lamps lit, dusk blue in the tall windows, the chairs empty.'
    },
    {
      name: 'salon-news-nora-back',
      usedBy: 'News post: Nora is back',
      aspectRatio: '3:2',
      prompt:
        'Close-up of a small wooden booster seat set on a styling chair in front of a mirror, a pair of scissors laid on the shelf below.'
    },
    {
      name: 'salon-news-colour-range',
      usedBy: 'News post: A new colour range without ammonia',
      aspectRatio: '3:2',
      prompt:
        'Close-up of a short wooden shelf holding a few plain unlabelled glass jars and tubes of hair colour, in soft earthy tones.'
    },
    {
      name: 'salon-news-giftcard',
      usedBy: 'News post: Gift cards are now available',
      aspectRatio: '3:2',
      prompt:
        'A small parcel wrapped in plain paper and tied with linen string, resting on a brass-edged counter, with scissors and a comb beside it.'
    }
  ]
};
