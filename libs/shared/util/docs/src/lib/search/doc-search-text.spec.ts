import { DOC_SEARCH_TEXT_LIMIT, docSearchText } from './doc-search-text';

const lexical = {
  root: {
    type: 'root',
    children: [
      {
        type: 'heading',
        tag: 'h2',
        children: [{ type: 'text', text: 'Setup' }]
      },
      {
        type: 'paragraph',
        children: [{ type: 'text', text: 'Call it' }]
      },
      {
        type: 'block',
        fields: { blockType: 'code', code: 'runTask()', language: 'ts' }
      },
      {
        type: 'block',
        fields: { blockType: 'other', code: 5, caption: 'ignored words' }
      }
    ]
  }
};

describe('docSearchText', () => {
  it('prefers markdown over rich text', () => {
    const text = docSearchText({
      title: 'Guide',
      markdown: 'From markdown',
      content: lexical
    });
    expect(text).toBe('guide from markdown');
  });

  it('falls back to the rich text with headings, paragraphs and code', () => {
    const tokens = docSearchText({
      title: 'Guide',
      markdown: '',
      content: lexical
    }).split(' ');
    expect(tokens).toEqual(
      expect.arrayContaining(['guide', 'setup', 'call', 'it', 'runtask'])
    );
    expect(tokens).not.toContain('ignored');
  });

  it('keeps block text apart', () => {
    const tokens = docSearchText({
      content: {
        root: {
          type: 'root',
          children: [
            { type: 'paragraph', children: [{ type: 'text', text: 'one' }] },
            { type: 'paragraph', children: [{ type: 'text', text: 'two' }] }
          ]
        }
      }
    }).split(' ');
    expect(tokens).toEqual(['one', 'two']);
  });

  it('handles null content and a missing title', () => {
    expect(docSearchText({ title: null, markdown: null, content: null })).toBe(
      ''
    );
    expect(docSearchText({ title: 'Only title', content: null })).toBe(
      'only title'
    );
  });

  it('truncates before normalising', () => {
    const text = docSearchText({
      markdown: 'a'.repeat(DOC_SEARCH_TEXT_LIMIT * 2)
    });
    expect(text.length).toBeLessThanOrEqual(DOC_SEARCH_TEXT_LIMIT);
  });
});
