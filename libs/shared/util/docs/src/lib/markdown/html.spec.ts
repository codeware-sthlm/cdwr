import { readFileSync } from 'node:fs';

import { stripHtml } from './html';

describe('stripHtml', () => {
  it('drops the README badge header', () => {
    const readme = readFileSync(
      `${import.meta.dirname}/../__fixtures__/repo/README.md`,
      'utf-8'
    );
    const result = stripHtml(readme);
    expect(result).not.toContain('<p');
    expect(result).not.toContain('<img');
    expect(result).toContain('Welcome to the mini repo. It has a table.');
  });

  it('turns a heading block into a markdown heading', () => {
    expect(stripHtml("<h1 align='center'>cdwr</h1>\n\nText")).toBe(
      '# cdwr\n\nText'
    );
    expect(stripHtml('<h3>A <b>bold</b> one</h3>')).toBe('### A bold one');
  });

  it('keeps the text of a paragraph and drops its badges', () => {
    const block = [
      "<p align='center'>",
      '  Lead sentence,',
      '  and more.',
      '  <br />',
      '  <br />',
      "  <a href='x'><img src='y' alt='z'></a>",
      '  &nbsp;',
      "  <a href='x'><img src='y' alt='z'></a>",
      '</p>',
      '',
      'After'
    ].join('\n');
    expect(stripHtml(block)).toBe('Lead sentence, and more.\n\nAfter');
  });

  it('drops a block that holds only images', () => {
    const block =
      '<p align="center">\n  <img src="a.png">\n  <a href="x"><img src="b.png"></a>\n</p>\n\nAfter';
    expect(stripHtml(block)).toBe('\nAfter');
  });

  it('reduces a centred README header to its title and lead', () => {
    const header = [
      '<p align="center">',
      '  <img width="200" src="./logo.png" alt="logo">',
      '</p>',
      '',
      "<h1 align='center'>cdwr</h1>",
      '',
      "<p align='center'>",
      '  The platform monorepo — a multi-tenant cms,',
      '  and the tooling that ships it.',
      '  <br />',
      "  <a href='https://npm.im/x'><img src='badge.svg' alt='npm'></a>",
      '  &nbsp;',
      "  <a href='./LICENSING.md'><img src='licence.svg' alt='licence'></a>",
      '</p>'
    ].join('\n');
    expect(
      stripHtml(header)
        .replace(/\n{2,}/g, '\n\n')
        .trim()
    ).toBe(
      '# cdwr\n\nThe platform monorepo — a multi-tenant cms, and the tooling that ships it.'
    );
  });

  it('decodes some entities and leaves &lt; &gt; &amp; encoded', () => {
    expect(
      stripHtml('<p>a&nbsp;b &amp; c &lt;d&gt; &quot;e&quot; &#39;f&#39;</p>')
    ).toBe('a b &amp; c &lt;d&gt; "e" \'f\'');
  });

  it('ends a text block at its closing tag', () => {
    expect(stripHtml('<h1>X</h1>\n<p>Lead</p>')).toBe('# X\n\nLead');
    expect(stripHtml('<h1>Title</h1>\nIntro **bold**.')).toBe(
      '# Title\n\nIntro **bold**.'
    );
    expect(stripHtml('<p>\n  One\n</P>\nNext line\n\nAfter')).toBe(
      'One\n\nNext line\n\nAfter'
    );
    expect(stripHtml('<center>Hi</center>\nKept')).toBe('Hi\n\nKept');
  });

  it('does not end a block at a closing tag of another kind', () => {
    expect(stripHtml('<h1>A\n</p>\nB</h1>')).toBe('# A B');
  });

  it('strips only real tags', () => {
    expect(stripHtml('<p>a < b and c > d <b>x</b></p>')).toBe(
      'a < b and c > d x'
    );
  });

  it('turns an anchor with text into a markdown link', () => {
    expect(
      stripHtml(
        "<p align='center'>Adding <a href='https://payloadcms.com'>Payload</a> in <a class=\"x\" href=\"https://nx.dev\" target=\"_blank\">your <b>Nx</b></a>\n<a href='u'><img src='b.svg'></a></p>"
      )
    ).toBe(
      'Adding [Payload](https://payloadcms.com) in [your Nx](https://nx.dev)'
    );
  });

  it('ends a dropped block at its closing tag', () => {
    expect(stripHtml('<div>metadata</div>\nAfter')).toBe('After');
  });

  it('leaves no tag that removing another one joins', () => {
    expect(stripHtml('<p>a <scr<b>ipt>x</p>')).not.toContain('<script');
  });

  it('still drops div, details, summary, table and picture blocks', () => {
    for (const tag of ['div', 'details', 'summary', 'table', 'picture']) {
      expect(stripHtml(`<${tag}>text</${tag}>\n\nAfter`)).toBe('\nAfter');
    }
  });

  it('keeps a line that starts with an inline tag', () => {
    expect(stripHtml('<a href="x">text</a> more')).toBe(
      '<a href="x">text</a> more'
    );
    expect(stripHtml('<img src="x"> after<br>next')).toBe(
      '<img src="x"> after next'
    );
  });

  it('removes multi-line comments', () => {
    expect(stripHtml('a\n<!-- one\ntwo -->\nb')).toBe('a\n\nb');
  });

  it('removes a comment that another comment hides', () => {
    const result = stripHtml('a <!-<!-- x -->-> b');
    expect(result).not.toContain('<!--');
    expect(result).toBe('a > b');
  });

  it('keeps inline html that is not a block start', () => {
    expect(stripHtml('Press <kbd>x</kbd>')).toBe('Press <kbd>x</kbd>');
  });

  it('leaves fenced code alone', () => {
    const body = '```html\n<p>hi</p><br>\n<!-- c -->\n```';
    expect(stripHtml(body)).toBe(body);
  });
});
