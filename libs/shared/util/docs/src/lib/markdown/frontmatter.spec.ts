import { splitFrontmatter } from './frontmatter';

describe('splitFrontmatter', () => {
  it('parses simple key value lines', () => {
    const result = splitFrontmatter(
      '---\nname: "Intro"\ndescription: Hello there\n---\n\n# Body'
    );
    expect(result.frontmatter).toEqual({
      name: 'Intro',
      description: 'Hello there'
    });
    expect(result.body).toBe('\n# Body');
  });

  it('returns the body as is without frontmatter', () => {
    expect(splitFrontmatter('# Body\n---\nx')).toEqual({
      frontmatter: undefined,
      body: '# Body\n---\nx'
    });
  });

  it('ignores an unclosed block', () => {
    expect(splitFrontmatter('---\nname: x\n').frontmatter).toBeUndefined();
  });
});
