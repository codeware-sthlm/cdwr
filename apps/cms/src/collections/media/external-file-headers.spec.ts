import { isRefusedByCsrf } from '../../utils/is-refused-by-csrf';

import { externalFileHeaders } from './external-file-headers';

const cookie = 'payload-token=abc; payload-totp=def; theme=dark';
const requestHeaders = {
  authorization: 'users API-Key secret',
  cookie,
  host: 'cms.cdwr.io',
  origin: 'https://cms.cdwr.io'
};
const url = 'https://cms.cdwr.io/api/media/file/a.jpg?prefix=cdwr-io';
const filter = externalFileHeaders(() => [
  'https://cms-host.fly.dev',
  'https://cms.cdwr.io'
]);
const sameOrigin = { cookie, 'sec-fetch-site': 'same-origin' };

describe('externalFileHeaders', () => {
  it('sends the cookie as same-origin to a relative url Payload resolved', () => {
    expect(filter({ ...requestHeaders }, { isSameOrigin: true, url })).toEqual(
      sameOrigin
    );
  });

  it('sends the cookie as same-origin to an absolute url on serverURL', () => {
    expect(filter({ ...requestHeaders }, { isSameOrigin: false, url })).toEqual(
      sameOrigin
    );
  });

  it.each([
    'https://example.com/a.jpg',
    'https://moon.cdwr.io/api/media/file/a.jpg',
    'http://cms.cdwr.io/api/media/file/a.jpg',
    'https://cms.cdwr.io.example.com/a.jpg',
    'not a url'
  ])('sends nothing to %s', (other) => {
    expect(
      filter({ ...requestHeaders }, { isSameOrigin: false, url: other })
    ).toEqual({});
  });

  it('sends nothing without a context', () => {
    expect(filter({ ...requestHeaders })).toEqual({});
  });

  it('reads the own urls on every call', () => {
    const own: Array<string | undefined> = [undefined];
    const live = externalFileHeaders(() => own);

    expect(live({ cookie }, { isSameOrigin: false, url })).toEqual({});
    own.push('https://cms.cdwr.io/');
    expect(live({ cookie }, { isSameOrigin: false, url })).toEqual(sameOrigin);
  });

  it('sends nothing when no own url is a url', () => {
    expect(
      externalFileHeaders(() => ['', undefined])(
        { ...requestHeaders },
        { url, isSameOrigin: false }
      )
    ).toEqual({});
  });

  it('sends an empty cookie when the request has none', () => {
    expect(filter({}, { isSameOrigin: false, url })).toEqual({
      cookie: '',
      'sec-fetch-site': 'same-origin'
    });
  });

  it('passes the CSRF check that refused the self-fetch before', () => {
    const check = (headers: Record<string, string>) =>
      isRefusedByCsrf({
        status: 403,
        headers: new Headers(headers),
        csrf: ['https://cms.cdwr.io'],
        cookiePrefix: 'payload'
      });

    expect(check({ cookie })).toBe(true);
    expect(check(filter({ cookie }, { isSameOrigin: false, url }))).toBe(false);
  });
});
