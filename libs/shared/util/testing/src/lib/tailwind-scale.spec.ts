import { describe, expect, it } from 'vitest';

import { arbitraryIn, isArbitrary } from './tailwind-scale';

describe('the Tailwind scale rules', () => {
  it('spots the shapes it exists for', () => {
    for (const token of [
      'text-[12px]',
      'gap-[var(--gap)]',
      'gap-(--gap)',
      'text-(--x)',
      'max-(--bp):hidden',
      'max-[600px]:hidden',
      '[&>a]:underline',
      '[&_[data-slot=x]]:p-0',
      'hover:[&>a]:underline',
      '[mask-type:luminance]',
      '*:data-[slot=x]:bg-warn'
    ])
      expect(isArbitrary(token), token).toBe(true);
    for (const token of [
      'text-xs',
      'md:grid-cols-5',
      'size-4.5',
      '[contenteditable=""],',
      '[contenteditable="true"]',
      'bg-warn/12',
      'sidebar-icon:hidden'
    ])
      expect(isArbitrary(token), token).toBe(false);
  });

  it('reads class text only, with the line of each token', () => {
    const src = [
      'const a = <p className="p-1',
      '  text-[12px]" />;',
      "const b = cn('flex', cond && 'gap-(--gap)');",
      'const c = cva(`x`, { variants: { v: { a: "[&_[data-slot=x]]:p-0" } } });',
      'const d = clsx(`a max-[600px]:hidden`);',
      "const e = /^COD-[0-9]+$/.test('^COD-[0-9]+$');",
      'const f = \'[contenteditable=""]\';',
      "const g = { className: 'w-[3px]' };"
    ].join('\n');
    expect(arbitraryIn(src)).toEqual([
      '2: text-[12px]',
      '3: gap-(--gap)',
      '4: [&_[data-slot=x]]:p-0',
      '5: max-[600px]:hidden',
      '8: w-[3px]'
    ]);
  });
});
