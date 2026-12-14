import type { Media } from '@codeware/shared/util/payload-types';
import { describe, expect, it } from 'vitest';

import { pickSizesForSlots, resolveImageSources } from './image-sources';

const media = {
  url: 'https://cdwr.io/api/media/file/a.png',
  sizes: {
    small: {
      url: 'https://cdwr.io/api/media/file/a-640.webp',
      width: 640,
      mimeType: 'image/webp'
    }
  }
} as unknown as Media;

describe('resolveImageSources', () => {
  it('loads an upload and its sizes from the visitor origin on the cms site', () => {
    const { src, sizes } = resolveImageSources(media, '');

    expect(src).toBe('/api/media/file/a.png');
    expect(sizes.map((size) => size.src)).toEqual([
      '/api/media/file/a-640.webp',
      '/api/media/file/a-640.webp'
    ]);
  });

  it('keeps the absolute urls on an external client', () => {
    const { src, sizes } = resolveImageSources(media, 'https://cms.test');

    expect(src).toBe('https://cdwr.io/api/media/file/a.png');
    expect(sizes[0]?.src).toBe('https://cdwr.io/api/media/file/a-640.webp');
  });

  it('keeps a remote example on its own origin', () => {
    const url = 'https://tiuqdqnfadzjngucaatb.supabase.co/storage/v1/a.png';
    const { src } = resolveImageSources({ url } as Media, '');

    expect(src).toBe(url);
  });
});

describe('pickSizesForSlots', () => {
  const sizes = [
    { src: 'l', width: 1200 },
    { src: 's', width: 400 },
    { src: 'm', width: 800 },
    { src: 'm', width: 800, ignoreMedia: true }
  ];

  it('picks the sm source first with a media query, then the narrow fallback', () => {
    expect(pickSizesForSlots(sizes, { narrow: 400, sm: 150 })).toEqual([
      {
        src: 's',
        width: 400,
        media: '(min-width: 640px)',
        ignoreMedia: true
      },
      { src: 'm', width: 800, ignoreMedia: true }
    ]);
  });

  it('emits one source when both slots pick the same size', () => {
    expect(pickSizesForSlots(sizes, { narrow: 250, sm: 300 })).toEqual([
      { src: 'm', width: 800, ignoreMedia: true }
    ]);
  });

  it('falls back to the largest size, or leaves sizes alone when there are none', () => {
    expect(pickSizesForSlots(sizes, { narrow: 2000, sm: 2000 })).toEqual([
      { src: 'l', width: 1200, ignoreMedia: true }
    ]);
    expect(pickSizesForSlots([], { narrow: 640, sm: 192 })).toEqual([]);
  });
});
