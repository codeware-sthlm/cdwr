import { type PreviewGrant, previewFrom, previewTokenIn } from './preview';

const grant: PreviewGrant = {
  token: 'body.sig',
  collection: 'pages',
  id: '42',
  locale: 'en',
  origin: 'https://admin.example.com'
};

describe('previewFrom', () => {
  it('reads the grant off the context', () => {
    expect(previewFrom({ nonce: 'abc', preview: grant })).toEqual(grant);
  });

  it.each([
    undefined,
    null,
    'text',
    {},
    { preview: null },
    { preview: { ...grant, id: 42 } },
    { preview: { token: 'body.sig' } }
  ])('has none in %j', (context) => {
    expect(previewFrom(context)).toBeNull();
  });
});

describe('previewTokenIn', () => {
  it.each([
    ['?preview=body.sig', 'body.sig'],
    ['?locale=en&preview=body.sig', 'body.sig'],
    ['preview=body.sig', 'body.sig']
  ])('reads %s', (search, token) => {
    expect(previewTokenIn(search)).toBe(token);
  });

  it.each(['', '?', '?preview=', '?locale=en'])('has none in %j', (search) => {
    expect(previewTokenIn(search)).toBeNull();
  });
});
