import { DOCS_CODE_LANGUAGES, codeLanguageFor } from './code-language';

describe('codeLanguageFor', () => {
  it.each([
    ['ts', 'ts'],
    ['TypeScript', 'ts'],
    ['tsx', 'tsx'],
    ['mjs', 'js'],
    ['javascript', 'js'],
    ['jsx', 'jsx'],
    ['sh', 'shell'],
    ['console', 'shell'],
    ['bash', 'bash'],
    ['jsonc', 'json'],
    ['yml', 'yaml'],
    ['ts title="a.ts"', 'ts'],
    ['toml', 'plaintext'],
    ['toString', 'plaintext'],
    ['', 'plaintext'],
    [undefined, 'plaintext']
  ])('maps %s to %s', (info, expected) => {
    expect(codeLanguageFor(info)).toBe(expected);
  });

  it('only returns known languages', () => {
    expect(DOCS_CODE_LANGUAGES).toContain(codeLanguageFor('sh'));
  });
});
