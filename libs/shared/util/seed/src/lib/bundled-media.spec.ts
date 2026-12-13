import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BUNDLED_MEDIA,
  BUNDLED_STOCK_MEDIA,
  isBundledMediaFile,
  isBundledStockMediaFile,
  withoutExtension
} from './bundled-media';

describe('the bundled media guards', () => {
  it('recognise every bundled file and nothing else', () => {
    for (const name of BUNDLED_MEDIA) {
      expect(isBundledMediaFile(name)).toBe(true);
    }
    expect(isBundledMediaFile('stock-hut-1.jpg')).toBe(false);
    expect(isBundledMediaFile('unknown.png')).toBe(false);
  });

  it('recognise every stock photo and nothing else', () => {
    for (const name of BUNDLED_STOCK_MEDIA) {
      expect(isBundledStockMediaFile(name)).toBe(true);
    }
    expect(isBundledStockMediaFile('earthrise.png')).toBe(false);
    expect(isBundledStockMediaFile('unknown.jpg')).toBe(false);
  });

  it('ships a file for every name, in the folder its list says', () => {
    const bundledDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      'bundled'
    );

    for (const name of BUNDLED_MEDIA) {
      expect(existsSync(path.join(bundledDir, 'media', name))).toBe(true);
    }
    for (const name of BUNDLED_STOCK_MEDIA) {
      expect(existsSync(path.join(bundledDir, 'stock-media', name))).toBe(true);
    }
  });

  it('has no name that is part of another once the extension is gone, since a lookup matches on contains', () => {
    const names: ReadonlyArray<string> = [
      ...BUNDLED_MEDIA,
      ...BUNDLED_STOCK_MEDIA
    ];
    const stems = names.map(withoutExtension);

    expect(new Set(stems).size).toBe(stems.length);
    for (const stem of stems) {
      expect(
        stems.filter((other) => other !== stem && other.includes(stem))
      ).toEqual([]);
    }
  });
});
