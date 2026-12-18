import {
  createHeadingSlugger,
  docHeadings,
  headingSlug,
  headingText,
  tocHeadings
} from './headings';

const heading = (tag: string, text: string) => ({
  type: 'heading',
  tag,
  children: [{ type: 'text', text }]
});

describe('headingSlug', () => {
  it.each([
    ['Getting Started', 'getting-started'],
    ["What's new?", 'whats-new'],
    ['C++ & Rust', 'c--rust'],
    ['Åsa Ö', 'åsa-ö'],
    ['snake_case', 'snake_case'],
    ['a  b', 'a--b']
  ])('slugs %s as %s', (text, slug) => {
    expect(headingSlug(text)).toBe(slug);
  });
});

describe('createHeadingSlugger', () => {
  it('numbers repeats', () => {
    const slug = createHeadingSlugger();
    expect(slug('foo')).toBe('foo');
    expect(slug('foo')).toBe('foo-1');
    expect(slug('foo')).toBe('foo-2');
  });

  it('does not collide with a later literal heading', () => {
    const slug = createHeadingSlugger();
    expect(slug('foo')).toBe('foo');
    expect(slug('foo')).toBe('foo-1');
    expect(slug('foo 1')).toBe('foo-1-1');
  });
});

describe('headingText', () => {
  it('joins the text of nested children', () => {
    expect(
      headingText({
        type: 'heading',
        children: [
          { type: 'text', text: 'Use ' },
          {
            type: 'link',
            children: [
              { type: 'text', text: 'the ' },
              { type: 'text', text: 'API' }
            ]
          }
        ]
      })
    ).toBe('Use the API');
  });
});

describe('docHeadings', () => {
  it('leaves out a heading with nothing to slug', () => {
    const content = {
      root: {
        children: [
          heading('h2', '🚀'),
          heading('h2', '***'),
          heading('h2', 'A')
        ]
      }
    };
    expect(docHeadings(content)).toEqual([{ level: 2, text: 'A', id: 'a' }]);
  });

  const content = {
    root: {
      children: [
        heading('h1', 'Title'),
        { type: 'paragraph', children: [{ type: 'text', text: 'Intro' }] },
        heading('h2', 'Setup'),
        heading('h3', 'Setup'),
        heading('h4', 'Deep')
      ]
    }
  };

  it('lists headings in order with unique ids', () => {
    expect(docHeadings(content)).toEqual([
      { level: 1, text: 'Title', id: 'title' },
      { level: 2, text: 'Setup', id: 'setup' },
      { level: 3, text: 'Setup', id: 'setup-1' },
      { level: 4, text: 'Deep', id: 'deep' }
    ]);
  });

  it('handles missing content', () => {
    expect(docHeadings(null)).toEqual([]);
    expect(docHeadings(undefined)).toEqual([]);
  });

  it('keeps levels 2 and 3 for the table of contents', () => {
    expect(tocHeadings(content).map((h) => h.id)).toEqual(['setup', 'setup-1']);
  });
});
