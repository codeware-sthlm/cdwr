import { extractTitle } from './title';

describe('extractTitle', () => {
  it('takes the first h1 and the blank line after it', () => {
    expect(extractTitle('# The `title`\n\nText\n\n# Other')).toEqual({
      title: 'The `title`',
      body: 'Text\n\n# Other'
    });
  });

  it('skips headings inside fences', () => {
    expect(extractTitle('```sh\n# comment\n```\n\n# Real')).toEqual({
      title: 'Real',
      body: '```sh\n# comment\n```\n'
    });
  });

  it('leaves deeper headings and returns no title', () => {
    expect(extractTitle('## Sub\n\ntext')).toEqual({
      title: undefined,
      body: '## Sub\n\ntext'
    });
  });
});
