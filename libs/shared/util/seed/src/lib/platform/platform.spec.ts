import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BUNDLED_STOCK_MEDIA } from '../bundled-media';
import { PlatformDefinitionSchema } from '../platform-definition.schema';

import { platform } from './platform';

/**
 * The data this is checked against lives one directory away, in
 * `bundled/stock-media` — resolved here rather than through
 * `bundledStockMediaPath`, which is behind the server-only entry point this
 * spec has no reason to import.
 */
const stockMediaDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../bundled/stock-media'
);

describe('the platform definition', () => {
  it('is a valid platform definition', () => {
    const result = PlatformDefinitionSchema.safeParse(platform);

    if (!result.success) {
      throw new Error(
        result.error.issues
          .map(
            ({ path: issuePath, message }) =>
              `${issuePath.join('.')}: ${message}`
          )
          .join('\n')
      );
    }

    expect(result.success).toBe(true);
  });

  it('ships every stock media file it states', () => {
    for (const { filename } of platform.stockMedia) {
      expect(existsSync(path.join(stockMediaDir, filename))).toBe(true);
    }
  });

  it('states each stock file once, with alt text, credit and licence', () => {
    const names = platform.stockMedia.map(({ filename }) => filename);

    expect(new Set(names).size).toBe(names.length);
    for (const { alt, credit, licence } of platform.stockMedia) {
      expect(alt.length).toBeGreaterThan(0);
      expect(credit).toBeTruthy();
      expect(licence).toBeTruthy();
    }
  });

  it('states every bundled stock file', () => {
    expect(platform.stockMedia.map(({ filename }) => filename).sort()).toEqual(
      [...BUNDLED_STOCK_MEDIA].sort()
    );
  });

  it('seeds the eight tenants the e2e suite and the platform agree on', () => {
    const slugs = platform.tenants.map(({ slug }) => slug);

    expect(slugs).toEqual([
      'cdwr-io',
      'codeware',
      'ks-vininfo',
      'showcase-tours',
      'showcase-salon',
      'showcase-blog',
      'showcase-samfalligheten',
      'moon',
      'star'
    ]);
  });

  it('opens signup with a code to spare, so a preview takes one as it boots', () => {
    expect(platform.signup.open).toBe(true);
    expect(platform.signup.inviteCodes.length).toBeGreaterThan(0);
  });
});
