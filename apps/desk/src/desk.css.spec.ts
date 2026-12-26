import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const read = (name: string): string =>
  readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8');

const styles = read('./styles.css');
const desk = read('./desk.css');

describe('the desk styles', () => {
  it('are dark only: the root sets the dark color scheme', () => {
    const root = /:root\s*\{[^}]*\}/.exec(styles)?.[0] ?? '';
    expect(root).toMatch(/color-scheme:\s*dark\s*;/);
  });

  it('have no light scheme to follow', () => {
    expect(styles).not.toMatch(/prefers-color-scheme:\s*light/);
    expect(desk).not.toMatch(/prefers-color-scheme:\s*light/);
  });

  // The desk layer sits below the utilities, so only an important rule beats a field's text-sm
  it('keep phone fields at 16px over any text utility', () => {
    const rule =
      /input,\s*select,\s*textarea\s*\{[^}]*\}/.exec(desk)?.[0] ?? '';
    expect(rule).toMatch(/font-size:\s*16px\s*!important\s*;/);
  });

  it('keep desk.css to the rules no utility can be', () => {
    const rules = desk.replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...rules.matchAll(/^\s*([^{}\s@][^{}]*)\{/gm)].map((m) =>
      m[1].replace(/\s+/g, ' ').trim()
    );
    expect(selectors).toEqual([
      '#root',
      'input, select, textarea',
      '.chart svg *',
      '.chart svg .hit'
    ]);
  });
});
