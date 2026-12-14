import type { Media } from '@codeware/shared/util/payload-types';
import { describe, expect, it } from 'vitest';

import { pickSizeForWidth, resolveImageSources } from './image-sources';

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

describe('pickSizeForWidth', () => {
  const sizes = [
    { src: 'l', width: 1200 },
    { src: 's', width: 400 },
    { src: 'm', width: 800 },
    { src: 'm', width: 800, ignoreMedia: true }
  ];

  it('picks the smallest size covering the slot at 2x, without a media query', () => {
    expect(pickSizeForWidth(sizes, 250)).toEqual([
      { src: 'm', width: 800, ignoreMedia: true }
    ]);
    expect(pickSizeForWidth(sizes, 150)).toEqual([
      { src: 's', width: 400, ignoreMedia: true }
    ]);
  });

  it('falls back to the largest size, or leaves sizes alone when there are none', () => {
    expect(pickSizeForWidth(sizes, 2000)).toEqual([
      { src: 'l', width: 1200, ignoreMedia: true }
    ]);
    expect(pickSizeForWidth([], 192)).toEqual([]);
  });
});
