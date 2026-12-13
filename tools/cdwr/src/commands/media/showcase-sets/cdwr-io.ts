import type { ShowcaseSet, ShowcaseShot } from '../showcase-manifest';

/**
 * The theme: light in a material.
 *
 * Things that carry, split or scatter light themselves — fibre, edge-lit
 * acrylic, dichroic film, woven mesh. Anything added here stays in that family,
 * because the family is what makes a later batch look related rather than
 * freshly rolled.
 *
 * **Say what the thing is and stop.** This preamble has been rewritten four
 * times and every rewrite that added a rule made the output worse: negative
 * space gave empty frames, fifteen stacked instructions gave rubbish, and the
 * staging notes — a workbench, dark slate — got rendered literally and looked
 * wrong. The best images this file has produced came from short prompts.
 *
 * Two rules survive, and neither is taste. **No lettering**, because generated
 * text is gibberish and would look broken on the page. **Dark background**,
 * because with nothing shared at all the six came back in six unrelated colour
 * worlds — a daylit living room next to a cool studio fan — and a set that does
 * not hang together is no use however good its members are. Constraining the
 * ground costs the model nothing; it keeps the subject, the palette, the light
 * and the angle.
 */
const style = 'No text or lettering. Dark background.';

const shots: Array<ShowcaseShot> = [
  {
    name: 'hero',
    usedBy: 'hero block — the opening claim on cdwr.io',
    aspectRatio: '16:9',
    prompt:
      'A dense bundle of fibre-optic strands fanning outward, light travelling ' +
      'up every filament to a bright tip.'
  },
  {
    name: 'feature-section',
    usedBy: 'feature-section block — the claim with evidence beneath it',
    aspectRatio: '16:9',
    prompt:
      'A row of a dozen clear acrylic panels standing parallel, each one ' +
      'edge-lit so its rim glows.'
  },
  {
    name: 'callout',
    usedBy: 'callout block — the mid-page ask',
    aspectRatio: '3:2',
    prompt:
      'A cluster of clear acrylic rods of different lengths standing on end, ' +
      'each rod glowing where the light leaves its cut top.'
  },
  {
    name: 'image',
    usedBy: 'image block — the gallery example for a captioned figure',
    aspectRatio: '3:2',
    prompt:
      'A sheet of dichroic film, crumpled and laid flat, every fold catching a ' +
      'different colour.'
  },
  {
    name: 'media',
    usedBy:
      'media block — its story only; the block is retired and has no gallery example',
    aspectRatio: '3:2',
    prompt:
      'Fine woven steel mesh with a light source directly behind it, moire ' +
      'rippling across the weave.'
  },
  {
    name: 'testimonial-portrait',
    usedBy: 'testimonial block — the attribution portrait',
    aspectRatio: '1:1',
    prompt:
      'A fresnel lens seen face-on, its concentric rings catching light right ' +
      'across the disc.'
  }
];

export const cdwrIo: ShowcaseSet = { name: 'cdwr-io', style, shots };
