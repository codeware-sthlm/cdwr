import { REPO_URL, docsUrl, repoFileUrl } from './urls';

describe('urls', () => {
  it('builds docs urls', () => {
    expect(docsUrl('start/intro')).toBe('/docs/start/intro');
    expect(docsUrl('start/intro', 'setup')).toBe('/docs/start/intro#setup');
  });

  it('builds repo file urls', () => {
    expect(repoFileUrl('a/b.md')).toBe(`${REPO_URL}/blob/main/a/b.md`);
    expect(repoFileUrl('a/b.md', 'x')).toBe(`${REPO_URL}/blob/main/a/b.md#x`);
  });
});
