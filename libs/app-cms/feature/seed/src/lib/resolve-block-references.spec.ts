import type { BlockDefinition } from '@codeware/shared/util/seed';

import {
  type ReferenceResolver,
  type UnresolvedReference,
  resolveBlockReferences
} from './resolve-block-references';

/** Knows about one of each kind, and nothing else. */
const resolver: ReferenceResolver = {
  media: (filename) => (filename === 'hero.jpg' ? 11 : undefined),
  tag: (slug) => (slug === 'reports' ? 22 : undefined),
  category: (slug) => (slug === 'news' ? 66 : undefined),
  form: (title) => (title === 'Contact' ? 33 : undefined),
  customComponent: (slug) => (slug === 'metric-card' ? 55 : undefined),
  reusableContent: (title) => (title === 'Shared' ? 44 : undefined)
};

const resolve = (block: unknown) => {
  const unresolved: Array<UnresolvedReference> = [];
  const resolved = resolveBlockReferences(
    block as BlockDefinition,
    resolver,
    unresolved
  );
  return { resolved, unresolved };
};

describe('resolveBlockReferences', () => {
  it('resolves a custom component by slug and keeps its props', () => {
    const { resolved, unresolved } = resolve({
      blockType: 'custom-component',
      component: { lookupSlug: 'metric-card' },
      props: { title: 'Visitors' }
    });

    expect(resolved['component']).toBe(55);
    expect(resolved['props']).toEqual({ title: 'Visitors' });
    expect(unresolved).toEqual([]);
  });

  it('reports a custom component that does not exist', () => {
    const { unresolved } = resolve({
      blockType: 'custom-component',
      component: { lookupSlug: 'absent' }
    });

    expect(unresolved).toEqual([
      { blockType: 'custom-component', field: 'component', lookup: 'absent' }
    ]);
  });

  it.each([
    ['hero', 'media'],
    ['feature-section', 'media'],
    ['image', 'media']
  ])('resolves %s.%s', (blockType, field) => {
    const { resolved, unresolved } = resolve({
      blockType,
      [field]: { lookupFilename: 'hero.jpg' }
    });

    expect(resolved[field]).toBe(11);
    expect(unresolved).toEqual([]);
  });

  it('resolves each gallery photo and keeps its size and caption', () => {
    const { resolved, unresolved } = resolve({
      blockType: 'gallery',
      items: [
        { image: { lookupFilename: 'hero.jpg' }, size: 'wide', caption: 'A' },
        { image: { lookupFilename: 'absent.jpg' }, size: 'tall' }
      ]
    });

    expect(resolved['items']).toEqual([
      { image: 11, size: 'wide', caption: 'A' },
      { image: { lookupFilename: 'absent.jpg' }, size: 'tall' }
    ]);
    expect(unresolved).toEqual([
      { blockType: 'gallery', field: 'items[1].image', lookup: 'absent.jpg' }
    ]);
  });

  it('resolves the callout image, which is not called media', () => {
    const { resolved } = resolve({
      blockType: 'callout',
      image: { lookupFilename: 'hero.jpg' }
    });

    expect(resolved['image']).toBe(11);
  });

  it('resolves both testimonial images independently', () => {
    const { resolved, unresolved } = resolve({
      blockType: 'testimonial',
      author: { name: 'Ada', avatar: { lookupFilename: 'hero.jpg' } },
      logo: { lookupFilename: 'absent.png' }
    });

    // The avatar is the author group's, so it resolves inside it
    expect(resolved['author']).toEqual({ name: 'Ada', avatar: 11 });
    // The one that failed is reported; the one that worked still resolved
    expect(unresolved).toEqual([
      { blockType: 'testimonial', field: 'logo', lookup: 'absent.png' }
    ]);
  });

  it("reports an author's avatar that leads nowhere by its path", () => {
    const { unresolved } = resolve({
      blockType: 'testimonial',
      author: { name: 'Ada', avatar: { lookupFilename: 'absent.png' } }
    });

    expect(unresolved).toEqual([
      { blockType: 'testimonial', field: 'author.avatar', lookup: 'absent.png' }
    ]);
  });

  it('resolves both letter pictures inside the signature group', () => {
    const { resolved, unresolved } = resolve({
      blockType: 'letter',
      signature: {
        name: 'Ada',
        portrait: { lookupFilename: 'hero.jpg' },
        signatureImage: { lookupFilename: 'hero.jpg' }
      }
    });

    expect(resolved['signature']).toEqual({
      name: 'Ada',
      portrait: 11,
      signatureImage: 11
    });
    expect(unresolved).toEqual([]);
  });

  it('reports a letter portrait and signature image that lead nowhere by their paths', () => {
    const { unresolved } = resolve({
      blockType: 'letter',
      signature: {
        name: 'Ada',
        portrait: { lookupFilename: 'absent.png' },
        signatureImage: { lookupFilename: 'gone.png' }
      }
    });

    expect(unresolved).toEqual([
      {
        blockType: 'letter',
        field: 'signature.portrait',
        lookup: 'absent.png'
      },
      {
        blockType: 'letter',
        field: 'signature.signatureImage',
        lookup: 'gone.png'
      }
    ]);
  });

  it('still resolves the signature image when the portrait is unresolved', () => {
    const { resolved, unresolved } = resolve({
      blockType: 'letter',
      signature: {
        portrait: { lookupFilename: 'absent.png' },
        signatureImage: { lookupFilename: 'hero.jpg' }
      }
    });

    expect(resolved['signature']).toMatchObject({ signatureImage: 11 });
    expect(unresolved).toEqual([
      { blockType: 'letter', field: 'signature.portrait', lookup: 'absent.png' }
    ]);
  });

  it('passes a letter without signature media through', () => {
    const block = { blockType: 'letter', signature: { name: 'Ada' } };
    const { resolved, unresolved } = resolve(block);

    expect(resolved).toEqual(block);
    expect(unresolved).toEqual([]);
  });

  it('passes a letter without a signature group through', () => {
    const block = { blockType: 'letter', greeting: 'Dear reader' };
    const { resolved, unresolved } = resolve(block);

    expect(resolved).toEqual(block);
    expect(unresolved).toEqual([]);
  });

  it('resolves a form by title', () => {
    const { resolved } = resolve({
      blockType: 'form',
      form: { lookupTitle: 'Contact' }
    });

    expect(resolved['form']).toBe(33);
  });

  it('resolves reusable content by title', () => {
    const { resolved } = resolve({
      blockType: 'reusable-content',
      reusableContent: { lookupTitle: 'Shared' }
    });

    expect(resolved['reusableContent']).toBe(44);
  });

  it('resolves a file area, which has both a media and a list of tags', () => {
    const { resolved } = resolve({
      blockType: 'file-area',
      media: { lookupFilename: 'hero.jpg' },
      tags: [{ lookupSlug: 'reports' }]
    });

    expect(resolved).toMatchObject({ media: 11, tags: [22] });
  });

  it('drops a tag it cannot resolve, and says which', () => {
    const { resolved, unresolved } = resolve({
      blockType: 'file-area',
      tags: [{ lookupSlug: 'reports' }, { lookupSlug: 'absent' }]
    });

    expect(resolved['tags']).toEqual([22]);
    expect(unresolved).toEqual([
      { blockType: 'file-area', field: 'tags', lookup: 'absent' }
    ]);
  });

  it('resolves the categories a posts listing is filtered on, and says which it cannot', () => {
    const { resolved, unresolved } = resolve({
      blockType: 'posts',
      title: 'News',
      categories: [{ lookupSlug: 'news' }, { lookupSlug: 'absent' }]
    });

    expect(resolved).toMatchObject({ title: 'News', categories: [66] });
    expect(unresolved).toEqual([
      { blockType: 'posts', field: 'categories', lookup: 'absent' }
    ]);
  });

  it('reports rather than silently dropping an unresolved reference', () => {
    // The whole point: a page shipping without its image, and nothing saying so
    const { resolved, unresolved } = resolve({
      blockType: 'hero',
      heading: 'Still here',
      media: { lookupFilename: 'absent.png' }
    });

    expect(resolved).toMatchObject({ heading: 'Still here' });
    expect(resolved['media']).toEqual({ lookupFilename: 'absent.png' });
    expect(unresolved).toEqual([
      { blockType: 'hero', field: 'media', lookup: 'absent.png' }
    ]);
  });

  it('leaves a field the definition omitted omitted', () => {
    const { resolved, unresolved } = resolve({
      blockType: 'hero',
      heading: 'No image'
    });

    expect(resolved).toEqual({ blockType: 'hero', heading: 'No image' });
    expect(unresolved).toEqual([]);
  });

  it.each(['content', 'code', 'posts', 'tours', 'spacing', 'card'])(
    'passes %s through untouched, having nothing to resolve',
    (blockType) => {
      const block = { blockType, anything: { lookupSlug: 'reports' } };
      const { resolved, unresolved } = resolve(block);

      expect(resolved).toEqual(block);
      expect(unresolved).toEqual([]);
    }
  );
});
