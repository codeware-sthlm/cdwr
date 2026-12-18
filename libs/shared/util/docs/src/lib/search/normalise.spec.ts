import { normaliseForSearch } from './normalise';

const tokens = (text: string) => normaliseForSearch(text).split(' ');

describe('normaliseForSearch', () => {
  it.each([
    ['getTenantContext', 'gettenantcontext get tenant context'],
    ['apply-site', 'apply-site apply site applysite'],
    ['--dry-run', 'dry-run dry run dryrun'],
    [
      'get_tenant_context',
      'get_tenant_context get tenant context gettenantcontext'
    ],
    ['HTTPServer', 'httpserver http server'],
    ['v2', 'v2'],
    ['Hello, World!', 'hello world']
  ])('normalises %s', (text, expected) => {
    expect(normaliseForSearch(text)).toBe(expected);
  });

  it('keeps digits with the word', () => {
    expect(tokens('parseV2Url')).toEqual(['parsev2url', 'parse', 'v2', 'url']);
  });

  it('drops a closing dot and emits no empty token', () => {
    expect(normaliseForSearch('Run it. -- ... done.')).toBe('run it done');
  });

  it('gives a partial query its whole form first', () => {
    expect(tokens('getTen')[0]).toBe('getten');
  });

  it.each([
    'getTenantContext',
    'apply-site',
    '--dry-run',
    'get_tenant_context'
  ])('makes overlapping tokens for text and query %s', (identifier) => {
    const text = new Set(tokens(`Use ${identifier} here`));
    const query = tokens(identifier);
    for (const token of query) expect(text.has(token)).toBe(true);
  });

  it('matches a query part against the text', () => {
    const text = new Set(tokens('call getTenantContext first'));
    expect(text.has('tenant')).toBe(true);
    expect(tokens('tenant').every((token) => text.has(token))).toBe(true);
  });
});
