import {
  BUNDLED_MEDIA,
  BUNDLED_STOCK_MEDIA,
  isBundledMediaFile,
  isBundledStockMediaFile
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
});
