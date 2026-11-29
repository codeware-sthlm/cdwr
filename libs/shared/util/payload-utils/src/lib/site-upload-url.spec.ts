import { describe, expect, it } from 'vitest';

import { siteUploadUrl } from './site-upload-url';

describe('siteUploadUrl', () => {
  it('cuts a media url on the primary domain to its path on the cms site', () => {
    expect(siteUploadUrl('https://cdwr.io/api/media/file/a.png', '')).toBe(
      '/api/media/file/a.png'
    );
  });

  it('cuts a media url on the Fly address the same way', () => {
    expect(
      siteUploadUrl(
        'https://cdwr-cms-cdwr-io.fly.dev/api/media/file/a-640x480.webp',
        ''
      )
    ).toBe('/api/media/file/a-640x480.webp');
  });

  it('cuts a stock media url too', () => {
    expect(
      siteUploadUrl('https://cdwr.io/api/stock-media/file/b.jpg', '')
    ).toBe('/api/stock-media/file/b.jpg');
  });

  it('keeps the query string and the encoded file name', () => {
    expect(
      siteUploadUrl('https://cdwr.io/api/media/file/a%20b.png?2024=1', '')
    ).toBe('/api/media/file/a%20b.png?2024=1');
  });

  it('keeps an external url on its own origin', () => {
    const url = 'https://tiuqdqnfadzjngucaatb.supabase.co/storage/v1/a.png';
    expect(siteUploadUrl(url, '')).toBe(url);
    expect(siteUploadUrl('https://cdwr.io/blocks/hero.svg', '')).toBe(
      'https://cdwr.io/blocks/hero.svg'
    );
  });

  it('keeps an absolute url as it is on an external client', () => {
    const url = 'https://cms.test/api/media/file/a.png';
    expect(siteUploadUrl(url, 'https://cms.test')).toBe(url);
  });

  it('joins a relative url to the Payload url', () => {
    expect(siteUploadUrl('/api/media/file/a.png', '')).toBe(
      '/api/media/file/a.png'
    );
    expect(siteUploadUrl('/api/media/file/a.png', 'https://cms.test')).toBe(
      'https://cms.test/api/media/file/a.png'
    );
  });

  it('takes a protocol-relative url as absolute', () => {
    expect(siteUploadUrl('//cdwr.io/api/media/file/a.png', '')).toBe(
      '/api/media/file/a.png'
    );
    expect(siteUploadUrl('//cdn.test/a.png', 'https://cms.test')).toBe(
      '//cdn.test/a.png'
    );
  });

  it('only matches the file route from the start of the path', () => {
    const url = 'https://cdwr.io/x/api/media/file/a.png';
    expect(siteUploadUrl(url, '')).toBe(url);
  });
});
