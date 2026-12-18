import type { Doc } from '@codeware/shared/util/payload-types';

import { type NextDoc, docChanges } from './compare';

const codeBlock = (fields: Record<string, unknown>) => ({
  type: 'block',
  version: 2,
  format: '',
  fields: { id: 'a', blockName: '', blockType: 'code', ...fields }
});

const link = (fields: Record<string, unknown>) => ({
  type: 'link',
  version: 3,
  fields: { url: 'https://example.com', ...fields },
  children: [{ type: 'text', text: 'x' }]
});

const content = (...children: unknown[]) =>
  ({
    root: { type: 'root', version: 1, children: [...children] }
  }) as unknown as Doc['content'];

const doc = (
  stored: Doc['content'],
  next: Doc['content'],
  status: Doc['_status'] = 'published'
) => {
  const base = {
    title: 'T',
    parent: null,
    order: 1,
    visibility: 'members',
    markdown: 'm'
  } as const;
  return docChanges(
    { ...base, content: stored, _status: status } as unknown as Doc,
    { ...base, content: next, _status: 'published' } as NextDoc
  );
};

describe('docChanges', () => {
  it('ignores defaults Payload stored on a block', () => {
    const next = content(codeBlock({ code: 'a' }));
    const stored = content(codeBlock({ code: 'a', band: 'none' }));
    expect(doc(stored, next)).toEqual([]);
  });

  it('ignores defaults Payload stored on a link', () => {
    const next = content({ type: 'paragraph', children: [link({})] });
    const stored = content({
      type: 'paragraph',
      children: [link({ newTab: false })]
    });
    expect(doc(stored, next)).toEqual([]);
  });

  it('still reports a changed value', () => {
    const next = content(codeBlock({ code: 'b' }));
    const stored = content(codeBlock({ code: 'a', band: 'none' }));
    expect(doc(stored, next)).toEqual(['content']);
  });

  it('reports a tree of another shape', () => {
    const next = content(codeBlock({ code: 'a' }), codeBlock({ code: 'b' }));
    const stored = content(codeBlock({ code: 'a', band: 'none' }));
    expect(doc(stored, next)).toEqual(['content']);
  });

  it.each(['draft', null] as const)(
    'reports a stored %s status as a change',
    (status) => {
      const same = content(codeBlock({ code: 'a' }));
      expect(doc(same, same, status)).toEqual(['_status']);
    }
  );
});
