import type { ShowcaseSet } from '../showcase-manifest';

/** Salong Lövnäsby, the hair salon showcase */
export const salon: ShowcaseSet = {
  name: 'salon',
  style:
    'Warm interior photograph, soft window daylight, old high-ceilinged workshop, wood and brass. No faces, no text or labels.',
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
        'A pair of scissors and a comb resting mid-work on a strand of hair, shallow focus, no face in frame.'
    },
    {
      name: 'salon-service-colour',
      usedBy: 'Services page, colour section',
      aspectRatio: '3:2',
      prompt:
        'A colour bowl with a brush and a stack of foil sheets on a wooden trolley, soft daylight from a window.'
    },
    {
      name: 'salon-service-barber',
      usedBy: 'Services page, beards and occasions section',
      aspectRatio: '3:2',
      prompt:
        'A barber chair with a folded hot towel steaming on its armrest, a brass-handled razor on a shelf beside it.'
    },
    {
      name: 'salon-about-ceiling',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'The high ceiling of an old workshop, painted wooden beams and a brass pendant lamp, seen from below.'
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
        'A worn wooden workbench left from the old shoemaker, now holding brushes, combs and a jar of clips.'
    },
    {
      name: 'salon-about-window-square',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'A large window with an old wooden frame looking out onto a small town square, an empty chair in the foreground.'
    },
    {
      name: 'salon-news-thursdays',
      usedBy: 'News post: Open until 20 on Thursdays',
      aspectRatio: '3:2',
      prompt:
        'The salon in evening light, lamps lit, dusk blue in the tall windows, the chairs empty.'
    },
    {
      name: 'salon-news-nora-back',
      usedBy: 'News post: Nora is back',
      aspectRatio: '3:2',
      prompt:
        'A small child-sized styling chair with a booster cushion beside a mirror, a pair of scissors laid on the shelf.'
    },
    {
      name: 'salon-news-colour-range',
      usedBy: 'News post: A new colour range without ammonia',
      aspectRatio: '3:2',
      prompt:
        'Rows of plain unlabelled tubes and jars of hair colour on a wooden shelf, in soft earthy tones.'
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
