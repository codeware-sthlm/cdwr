import { SHOWCASE_LISTING, sanitizeSvg } from '@codeware/shared/util/pure';

import { SHOWCASES } from '../showcases';

import { showcaseIcon } from './showcase-helpers';

describe('showcaseIcon', () => {
  const { svgCode } = showcaseIcon('showcase-salon');

  it("draws the card's heroicon as a standalone SVG", () => {
    expect(svgCode).toMatch(
      /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 20 20" /
    );
    expect(svgCode).toContain('fill-rule="evenodd"');
    expect(svgCode).toContain('clip-rule="evenodd"');
    expect(svgCode).toMatch(/<path [^>]*d="M1\.469 3\.75/);
    expect(svgCode).toMatch(/<\/svg>$/);
  });

  it("fills it with the card's colour in hex, which a bitmap renderer reads", () => {
    // rose-500
    expect(svgCode).toMatch(/ fill="#[0-9a-f]{6}"/);
    expect(svgCode).not.toContain('currentColor');
    expect(svgCode).not.toContain('oklch');
  });

  it('passes the site settings sanitiser unchanged in what it draws', () => {
    expect(sanitizeSvg(svgCode)).toContain('d="M1.469 3.75');
  });

  it('gives every showcase a different mark', () => {
    const marks = SHOWCASES.map(({ slug }) => showcaseIcon(slug).svgCode);

    expect(new Set(marks).size).toBe(marks.length);
  });
});

describe.each(SHOWCASES.map(({ slug }) => slug))('%s', (slug) => {
  it('sets the icon its cdwr.io card draws as the site icon', () => {
    const showcase = SHOWCASES.find((entry) => entry.slug === slug);

    expect(showcase?.definition.siteSettings?.general?.icon).toEqual(
      showcaseIcon(slug)
    );
    expect(SHOWCASE_LISTING[slug].brand.icon).toMatch(/Icon$/);
  });
});
