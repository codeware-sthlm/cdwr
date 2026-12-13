import { SETS, SET_NAMES } from '.';

const allShots = SET_NAMES.flatMap((name) => SETS[name].shots);

describe('showcase sets', () => {
  it('lists every set, each under its own name', () => {
    expect(SET_NAMES).toEqual([
      'cdwr-io',
      'tours',
      'salon',
      'blog',
      'association'
    ]);
    for (const name of SET_NAMES) expect(SETS[name].name).toBe(name);
  });

  it('has the planned number of shots per set', () => {
    expect(
      Object.fromEntries(SET_NAMES.map((n) => [n, SETS[n].shots.length]))
    ).toEqual({
      'cdwr-io': 6,
      tours: 14,
      salon: 12,
      blog: 13,
      association: 11
    });
  });

  it('keeps cdwr-io exactly as it was', () => {
    const { style, shots } = SETS['cdwr-io'];
    expect(style).toBe('No text or lettering. Dark background.');
    expect(shots.map((s) => [s.name, s.aspectRatio, s.prompt])).toEqual([
      [
        'hero',
        '16:9',
        'A dense bundle of fibre-optic strands fanning outward, light travelling up every filament to a bright tip.'
      ],
      [
        'feature-section',
        '16:9',
        'A row of a dozen clear acrylic panels standing parallel, each one edge-lit so its rim glows.'
      ],
      [
        'callout',
        '3:2',
        'A cluster of clear acrylic rods of different lengths standing on end, each rod glowing where the light leaves its cut top.'
      ],
      [
        'image',
        '3:2',
        'A sheet of dichroic film, crumpled and laid flat, every fold catching a different colour.'
      ],
      [
        'media',
        '3:2',
        'Fine woven steel mesh with a light source directly behind it, moire rippling across the weave.'
      ],
      [
        'testimonial-portrait',
        '1:1',
        'A fresnel lens seen face-on, its concentric rings catching light right across the disc.'
      ]
    ]);
  });

  it('names no file as a substring of another, since media is matched with contains', () => {
    const names = SET_NAMES.filter((n) => n !== 'cdwr-io').flatMap((n) =>
      SETS[n].shots.map((s) => s.name)
    );
    expect(new Set(names).size).toBe(names.length);
    for (const a of names) {
      for (const b of names) {
        if (a !== b) expect(b.includes(a), `${a} in ${b}`).toBe(false);
      }
    }
    for (const name of SET_NAMES.filter((n) => n !== 'cdwr-io')) {
      for (const shot of SETS[name].shots) {
        expect(shot.name).toMatch(/^[a-z]+-[a-z0-9]+(-[a-z0-9]+)*$/);
      }
    }
  });

  it('has the planned number of shots in all', () => {
    expect(allShots.length).toBe(56);
  });

  it('asks for no text in any showcase prompt or style', () => {
    const cues = /\b(sign|signs|logo|caption|poster|label|lettering)\b/i;
    for (const name of SET_NAMES.filter((n) => n !== 'cdwr-io')) {
      // A style may rule text out ("No text, signs or faces"), so skip those sentences
      const asked = SETS[name].style
        .split(/(?<=\.)\s+/)
        .filter((sentence) => !/^no\b/i.test(sentence))
        .join(' ');
      expect(asked, name).not.toMatch(cues);
      for (const shot of SETS[name].shots) {
        expect(shot.prompt, shot.name).not.toMatch(cues);
      }
    }
  });
});
