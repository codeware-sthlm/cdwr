export const DOCS_CODE_LANGUAGES = [
  'ts',
  'tsx',
  'js',
  'jsx',
  'shell',
  'bash',
  'json',
  'yaml',
  'plaintext'
] as const;

export type DocsCodeLanguage = (typeof DOCS_CODE_LANGUAGES)[number];

const LANGUAGE_BY_ALIAS: Record<string, DocsCodeLanguage> = {
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  js: 'js',
  javascript: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'jsx',
  sh: 'shell',
  zsh: 'shell',
  console: 'shell',
  shell: 'shell',
  bash: 'bash',
  json: 'json',
  jsonc: 'json',
  yaml: 'yaml',
  yml: 'yaml'
};

/** Map a fence info string to a language the docs code block supports. */
export const codeLanguageFor = (
  fenceInfo: string | undefined
): DocsCodeLanguage => {
  const word = (fenceInfo ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  return Object.hasOwn(LANGUAGE_BY_ALIAS, word)
    ? (LANGUAGE_BY_ALIAS[word] ?? 'plaintext')
    : 'plaintext';
};
