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
