import { type LinkContext, rewriteLinks } from './links';

const ctx: LinkContext = {
  file: 'guide/intro.md',
  docPathByFile: new Map([
    ['guide/details.md', 'start/more-details'],
    ['README.md', 'start']
  ]),
  exists: (path) =>
    ['other/notes.md', 'guide/details.md', 'README.md', 'tools/x.md'].includes(
      path
    )
};

const rewrite = (markdown: string, context = ctx) =>
  rewriteLinks(markdown, context);

describe('rewriteLinks', () => {
  it('points a manifest doc at its docs url with the anchor', () => {
    expect(rewrite('[s](./details.md#setup)')).toEqual({
      markdown: '[s](/docs/start/more-details#setup)',
      warnings: []
    });
  });

  it('points an existing repo file at the repo', () => {
    expect(rewrite('[n](../other/notes.md "Notes")').markdown).toBe(
      '[n](https://github.com/codeware-sthlm/cdwr/blob/main/other/notes.md "Notes")'
    );
  });

  it('falls back to the repo root', () => {
    expect(rewrite('[r](tools/x.md)').markdown).toBe(
      '[r](https://github.com/codeware-sthlm/cdwr/blob/main/tools/x.md)'
    );
    expect(rewrite('[r](README.md)').markdown).toBe('[r](/docs/start)');
  });

  it('never resolves a link outside the repo', () => {
    const outside: LinkContext = {
      ...ctx,
      file: 'intro.md',
      exists: () => true
    };
    for (const target of ['../secret.md', '../../etc/x.md']) {
      expect(rewrite(`[x](${target})`, outside)).toEqual({
        markdown: `[x](${target})`,
        warnings: [`intro.md: link to '${target}' leads nowhere`]
      });
    }
  });

  it('keeps a missing link and warns', () => {
    expect(rewrite('[m](missing.md)')).toEqual({
      markdown: '[m](missing.md)',
      warnings: ["guide/intro.md: link to 'missing.md' leads nowhere"]
    });
  });

  it('leaves http, mailto and anchor-only links alone', () => {
    const text =
      '[a](https://x.dev/a) [b](http://x.dev) [c](mailto:a@b.se) [d](#top)';
    expect(rewrite(text)).toEqual({ markdown: text, warnings: [] });
  });

  it('skips inline code and fences', () => {
    const text = '`[a](missing.md)`\n\n```md\n[a](missing.md)\n```';
    expect(rewrite(text)).toEqual({ markdown: text, warnings: [] });
  });

  it('replaces inline images with their alt text', () => {
    expect(rewrite('Status ![ok](b.svg) done ![](c.svg).').markdown).toBe(
      'Status ok done .'
    );
  });

  it('turns a linked image into a text link', () => {
    expect(rewrite('[![Build](b.svg)](https://x.dev/build)').markdown).toBe(
      '[Build](https://x.dev/build)'
    );
  });

  it('leaves an image that is a whole paragraph', () => {
    const text = 'a\n\n![Diagram](../assets/pic.png)\n\nb';
    expect(rewrite(text).markdown).toBe(text);
  });
});
