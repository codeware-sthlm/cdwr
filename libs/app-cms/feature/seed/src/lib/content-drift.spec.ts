import { contentDrift } from './content-drift';

/** Lexical as Payload stores it, with the bookkeeping an admin save writes. */
const richText = (
  ...nodes: Array<{ type?: string; tag?: string; text: string }>
) => ({
  root: {
    type: 'root',
    version: 1,
    format: '',
    indent: 0,
    direction: 'ltr',
    children: nodes.map(({ type = 'paragraph', tag, text }) => ({
      type,
      ...(tag ? { tag } : {}),
      version: 1,
      format: '',
      indent: 0,
      direction: 'ltr',
      textFormat: 0,
      children: [{ type: 'text', text, version: 1, format: 0, detail: 0 }]
    }))
  }
});

const contentBlock = (text: string) => ({
  blockType: 'content',
  columns: [{ size: 'full', richText: richText({ text }) }]
});

describe('contentDrift', () => {
  it('finds nothing when the stored blocks match', () => {
    const layout = [contentBlock('We use Brevo to send mail.')];

    expect(
      contentDrift({ name: 'Privacy', layout }, { name: 'Privacy', layout })
    ).toBeUndefined();
  });

  it('ignores what Payload fills in that the definition does not state', () => {
    const stated = { layout: [contentBlock('Hello')] };
    const held = {
      id: 12,
      updatedAt: '2026-12-11T10:00:00Z',
      layout: [
        {
          id: 'abc123',
          blockName: null,
          ...contentBlock('Hello'),
          columns: [
            {
              id: 'col1',
              size: 'full',
              enableLink: false,
              richText: richText({ text: 'Hello' })
            }
          ]
        }
      ]
    };

    expect(contentDrift(stated, held)).toBeUndefined();
  });

  it('ignores the editor bookkeeping in rich text', () => {
    const stated = { layout: [contentBlock('Hello')] };
    const saved = richText({ text: 'Hello' });
    saved.root.direction = 'rtl';
    saved.root.version = 2;
    saved.root.children[0].format = 'center';
    saved.root.children[0].indent = 1;
    saved.root.children[0].textFormat = 1;

    expect(
      contentDrift(stated, {
        layout: [
          { blockType: 'content', columns: [{ size: 'full', richText: saved }] }
        ]
      })
    ).toBeUndefined();
  });

  it('reports a changed paragraph with an excerpt of the stated text', () => {
    const before =
      'We send mail through a provider that processes your address on our behalf. Today that provider is SendGrid, in the United States.';
    const after = before.replace('SendGrid, in the United States', 'Brevo');

    expect(
      contentDrift(
        { layout: [contentBlock('Intro'), contentBlock(after)] },
        { layout: [contentBlock('Intro'), contentBlock(before)] }
      )
    ).toEqual({
      changes: [
        {
          field: 'layout',
          index: 1,
          blockType: 'content',
          change: 'changed',
          excerpt: expect.stringContaining('Brevo')
        }
      ]
    });
  });

  it('counts a paragraph turned into a heading as a change', () => {
    const stated = {
      layout: [
        {
          blockType: 'content',
          columns: [
            { richText: richText({ type: 'heading', tag: 'h2', text: 'Mail' }) }
          ]
        }
      ]
    };

    expect(
      contentDrift(stated, { layout: [contentBlock('Mail')] })?.changes
    ).toEqual([
      {
        field: 'layout',
        index: 0,
        blockType: 'content',
        change: 'changed',
        excerpt: 'Mail'
      }
    ]);
  });

  it('reports a paragraph the tenant has beyond the definition', () => {
    const stated = {
      layout: [
        {
          blockType: 'content',
          columns: [{ richText: richText({ text: 'One' }) }]
        }
      ]
    };
    const held = {
      layout: [
        {
          blockType: 'content',
          columns: [
            { richText: richText({ text: 'One' }, { text: 'An admin edit' }) }
          ]
        }
      ]
    };

    expect(contentDrift(stated, held)?.changes).toEqual([
      { field: 'layout', index: 0, blockType: 'content', change: 'changed' }
    ]);
  });

  it('reports blocks added and removed by position', () => {
    expect(
      contentDrift(
        { layout: [contentBlock('One'), contentBlock('Two')] },
        { layout: [contentBlock('One')] }
      )?.changes
    ).toEqual([
      {
        field: 'layout',
        index: 1,
        blockType: 'content',
        change: 'added',
        excerpt: 'Two'
      }
    ]);

    expect(
      contentDrift(
        { layout: [contentBlock('One')] },
        { layout: [contentBlock('One'), { blockType: 'hero' }] }
      )?.changes
    ).toEqual([
      { field: 'layout', index: 1, blockType: 'hero', change: 'removed' }
    ]);
  });

  it('reports a changed field outside the layout', () => {
    expect(
      contentDrift(
        { header: 'Privacy policy', name: 'Privacy' },
        { header: 'Privacy', name: 'Privacy' }
      )?.changes
    ).toEqual([
      { field: 'header', change: 'changed', excerpt: 'Privacy policy' }
    ]);
  });

  it('compares a post body as rich text', () => {
    expect(
      contentDrift(
        { title: 'News', content: richText({ text: 'New text' }) },
        { title: 'News', content: richText({ text: 'Old text' }) }
      )?.changes
    ).toEqual([{ field: 'content', change: 'changed', excerpt: 'New text' }]);
  });

  it('names the text, not a setting, when both differ', () => {
    expect(
      contentDrift(
        { layout: [contentBlock('Brevo')] },
        {
          layout: [
            {
              blockType: 'content',
              columns: [
                { size: 'half', richText: richText({ text: 'SendGrid' }) }
              ]
            }
          ]
        }
      )?.changes[0].excerpt
    ).toBe('Brevo');
  });

  it('keeps an excerpt on one line', () => {
    expect(
      contentDrift({ header: 'Mail\nthrough Brevo' }, { header: 'Mail' })
        ?.changes[0].excerpt
    ).toBe('Mail through Brevo');
  });

  it('takes a stated null as a field left empty', () => {
    expect(
      contentDrift({ header: null, layout: [] }, { layout: [] })
    ).toBeUndefined();
  });
});
