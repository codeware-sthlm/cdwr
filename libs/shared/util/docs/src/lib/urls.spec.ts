import { REPO_URL, docsUrl, repoBlobUrl, repoFileUrl } from './urls';

describe('urls', () => {
  it('builds docs urls', () => {
    expect(docsUrl('start/intro')).toBe('/docs/start/intro');
    expect(docsUrl('start/intro', 'setup')).toBe('/docs/start/intro#setup');
  });

  it('builds repo file urls', () => {
    expect(repoFileUrl('a/b.md')).toBe(`${REPO_URL}/blob/main/a/b.md`);
    expect(repoFileUrl('a/b.md', 'x')).toBe(`${REPO_URL}/blob/main/a/b.md#x`);
  });

  it('builds repo blob urls at a ref', () => {
    expect(repoBlobUrl('a/b.md', 'abc123')).toBe(
      `${REPO_URL}/blob/abc123/a/b.md`
    );
  });
});
