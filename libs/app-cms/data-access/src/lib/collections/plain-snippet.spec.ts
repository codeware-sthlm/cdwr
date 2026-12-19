import { plainSnippet } from './plain-snippet';

describe('plainSnippet', () => {
  it.each([
    {
      name: 'drops hit markers, heading marks, emphasis and code ticks',
      input: '## Run <<apply-site>> with `--dry-run`\n**now**',
      expected: 'Run apply-site with --dry-run now'
    },
    {
      name: 'drops alert markers with their quote mark',
      input: '> [!NOTE]\n> Reset <<deletes>> local content',
      expected: 'Reset deletes local content'
    },
    {
      name: 'covers every alert kind, in any case',
      input: '[!tip] a [!IMPORTANT] b [!WARNING] c [!CAUTION] d',
      expected: 'a b c d'
    },
    {
      name: 'keeps the text of links and images',
      input: 'See [the <<guide>>](https://example.com/a_b) and ![logo](a.png)',
      expected: 'See the guide and logo'
    },
    {
      name: 'keeps the text of reference links',
      input: 'Read [the docs][docs] first',
      expected: 'Read the docs first'
    },
    {
      name: 'drops table pipes and the delimiter row',
      input: '| Flag | Default |\n| --- | :---: |\n| `-d` | off |',
      expected: 'Flag Default -d off'
    },
    {
      name: 'drops list markers but not hyphens inside words',
      input: '- one\n+ two\n1. three <<apply-site>>',
      expected: 'one two three apply-site'
    },
    {
      name: 'drops a horizontal rule',
      input: 'before\n---\nafter',
      expected: 'before after'
    },
    {
      name: 'drops html tags and strikethrough',
      input: 'a<br>b ~~gone~~ c <strong>bold</strong>',
      expected: 'a b gone c bold'
    },
    {
      name: 'drops html tags with attributes, in any case',
      input: '<DIV class="x">a</DIV><img src="a.png" /><Details>b</Details>',
      expected: 'a b'
    },
    {
      name: 'keeps a typescript generic and its hit',
      input: 'type <<Record<string, string>>> of <T>',
      expected: 'type Record<string, string> of <T>'
    },
    {
      name: 'keeps a component tag',
      input: '<CommandList className="max-h-96"> and <MermaidBlock />',
      expected: '<CommandList className="max-h-96"> and <MermaidBlock />'
    },
    {
      name: 'keeps underscores in identifiers and hashes inside text',
      input: 'call <<get_tenant_context>> for #123 in C#',
      expected: 'call get_tenant_context for #123 in C#'
    },
    {
      name: 'keeps an arrow, since only a leading quote mark is syntax',
      input: 'a -> b',
      expected: 'a -> b'
    },
    {
      name: 'drops a link cut open at the end of the snippet',
      input: 'text [half a link',
      expected: 'text half a link'
    },
    {
      name: 'puts it on one line',
      input: 'one\n\n\ttwo   three\n',
      expected: 'one two three'
    },
    { name: 'gives nothing for nothing', input: '', expected: '' }
  ])('$name', ({ input, expected }) => {
    expect(plainSnippet(input)).toBe(expected);
  });
});
