import type { ShowcaseSet } from '../showcase-manifest';

/** Salong Lövnäsby, the hair salon showcase */
export const salon: ShowcaseSet = {
  name: 'salon',
  style:
    'Bright interior photograph of an ordinary modern hair salon, clean lines, light wood and white surfaces, soft daylight. No faces, no text or labels.',
  shots: [
    {
      name: 'salon-home-hero-studio',
      usedBy: 'Home page hero',
      aspectRatio: '16:9',
      prompt:
        'A bright modern hair salon with large shop windows, a row of styling chairs facing round mirrors, a few green plants, an empty room.'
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
        'Close-up of the armrest of a black barber chair with a rolled white towel on it, a straight razor and a beard brush on a white shelf beside it.'
    },
    {
      name: 'salon-about-lights',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'Simple pendant lights hanging over the styling stations of a bright salon, seen from slightly below.'
    },
    {
      name: 'salon-about-basins',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'A row of black wash basins with reclining chairs along a light wall, folded towels on a shelf, empty.'
    },
    {
      name: 'salon-about-benchtop',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'Close-up of a light wooden station counter holding brushes, combs and a jar of clips, no mirror in the frame.'
    },
    {
      name: 'salon-about-window-street',
      usedBy: 'About page collage',
      aspectRatio: '3:2',
      prompt:
        'A large shop window seen from inside, a quiet town street clearly visible outside, an empty styling chair in the foreground.'
    },
    {
      name: 'salon-news-thursdays',
      usedBy: 'News post: Open until 20 on Thursdays',
      aspectRatio: '3:2',
      prompt:
        'The salon in evening light, lamps lit, dusk blue in the shop windows, the chairs empty.'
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
        'Close-up of a white shelf holding a few plain unlabelled bottles and tubes of hair colour, in soft earthy tones.'
    },
    {
      name: 'salon-news-giftcard',
      usedBy: 'News post: Gift cards are now available',
      aspectRatio: '3:2',
      prompt:
        'A small parcel wrapped in plain paper and tied with linen string, resting on a light wooden reception counter, with scissors and a comb beside it.'
    }
  ]
};
