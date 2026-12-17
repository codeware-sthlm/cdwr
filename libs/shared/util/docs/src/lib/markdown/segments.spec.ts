import { segmentMarkdown } from './segments';

describe('segmentMarkdown', () => {
  it('merges prose and trims blank edges', () => {
    expect(segmentMarkdown('\n\nOne\n\nTwo\n\n')).toEqual([
      { kind: 'markdown', markdown: 'One\n\nTwo' }
    ]);
  });

  it('makes code segments with a mapped language', () => {
    expect(segmentMarkdown('a\n\n```sh\npnpm i\n```\n\nb')).toEqual([
      { kind: 'markdown', markdown: 'a' },
      { kind: 'code', language: 'shell', code: 'pnpm i' },
      { kind: 'markdown', markdown: 'b' }
    ]);
  });

  it('falls back to plaintext for unknown and empty info', () => {
    expect(segmentMarkdown('```toml\nx=1\n```\n```\ny\n```')).toEqual([
      { kind: 'code', language: 'plaintext', code: 'x=1' },
      { kind: 'code', language: 'plaintext', code: 'y' }
    ]);
  });

  it('makes mermaid segments', () => {
    expect(segmentMarkdown('```mermaid\ngraph TD\n  A --> B\n```')).toEqual([
      { kind: 'mermaid', code: 'graph TD\n  A --> B' }
    ]);
  });

  it('closes a fence only with an equal or longer one of the same char', () => {
    const body = '````md\n```ts\ninner\n```\n~~~~\n````\nafter';
    expect(segmentMarkdown(body)).toEqual([
      { kind: 'code', language: 'plaintext', code: '```ts\ninner\n```\n~~~~' },
      { kind: 'markdown', markdown: 'after' }
    ]);
  });

  it('runs an unclosed fence to the end', () => {
    expect(segmentMarkdown('```ts\nconst a = 1')).toEqual([
      { kind: 'code', language: 'ts', code: 'const a = 1' }
    ]);
  });

  it('makes alerts and cleans headings and list markers', () => {
    const body =
      'Before\n\n> [!warning]\n> ## Careful\n> - one\n> 2. two\n>\n> plain\n\nAfter';
    expect(segmentMarkdown(body)).toEqual([
      { kind: 'markdown', markdown: 'Before' },
      {
        kind: 'alert',
        alert: 'warning',
        markdown: 'Careful\none\ntwo\n\nplain'
      },
      { kind: 'markdown', markdown: 'After' }
    ]);
  });

  it('keeps an ordinary blockquote as prose', () => {
    expect(segmentMarkdown('> quote')).toEqual([
      { kind: 'markdown', markdown: '> quote' }
    ]);
  });

  it('makes a lone image paragraph an image segment', () => {
    expect(segmentMarkdown('a\n\n  ![Alt text](../x/pic.png)  \n\nb')).toEqual([
      { kind: 'markdown', markdown: 'a' },
      { kind: 'image', src: '../x/pic.png', alt: 'Alt text' },
      { kind: 'markdown', markdown: 'b' }
    ]);
  });

  it('keeps an image inside a sentence as prose', () => {
    expect(segmentMarkdown('See ![a](b.png) here')).toEqual([
      { kind: 'markdown', markdown: 'See ![a](b.png) here' }
    ]);
  });
});
