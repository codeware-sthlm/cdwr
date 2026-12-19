import { dropContentsLists } from './contents';

describe('dropContentsLists', () => {
  it('drops the marked heading with its nested list', () => {
    const body = [
      'Intro',
      '',
      '## Contents <!-- omit in toc -->',
      '',
      '- [Packages](#packages)',
      '  - [Nx Plugins](#nx-plugins)',
      '- [Development](#development)',
      '',
      '## Packages',
      'Text'
    ].join('\n');
    expect(dropContentsLists(body)).toBe('Intro\n\n## Packages\nText');
  });

  it('accepts a table of contents and numbered items', () => {
    const body =
      '# Table of Contents <!--omit in toc-->\n1. [A](#a)\n2. [B](#b)\nEnd';
    expect(dropContentsLists(body)).toBe('End');
  });

  it('accepts omit from toc', () => {
    const body = '## Contents <!-- omit from toc -->\n\n- [A](#a)\nEnd';
    expect(dropContentsLists(body)).toBe('End');
  });

  it('ends the drop at an indented non-list line after a blank line', () => {
    const body = '## Contents <!-- omit in toc -->\n- [A](#a)\n\n    code();';
    expect(dropContentsLists(body)).toBe('    code();');
  });

  it('drops an indented continuation directly after a list line', () => {
    const body = '## Contents <!-- omit in toc -->\n- [A](#a)\n  more\nEnd';
    expect(dropContentsLists(body)).toBe('End');
  });

  it('keeps other headings marked omit in toc', () => {
    const body = '#### Plugin <!-- omit in toc -->\n\n- item';
    expect(dropContentsLists(body)).toBe(body);
  });

  it('keeps a contents heading without the marker', () => {
    const body = '## Contents\n\n- item';
    expect(dropContentsLists(body)).toBe(body);
  });

  it('ignores fenced code', () => {
    const body = '```md\n## Contents <!-- omit in toc -->\n- [A](#a)\n```';
    expect(dropContentsLists(body)).toBe(body);
  });
});
