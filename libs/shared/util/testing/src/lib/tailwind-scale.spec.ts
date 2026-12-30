import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  arbitraryIn,
  classConstantsIn,
  isArbitrary,
  scaleVerdict,
  scanScale
} from './tailwind-scale';

describe('the class constants', () => {
  it('takes an UPPER_CASE object holding a string of classes for one', () => {
    const src = [
      "const HIDE = { host: '@max-4xl:hidden', pr: '@max-xl:hidden' };",
      "export const PANE = { list: 'flex flex-col gap-2', note: 'No rows' } as const;",
      "const MAP = { sm: '@max-sm:hidden' } satisfies Record<string, string>;"
    ].join('\n');
    expect(classConstantsIn(src)).toEqual(['1: HIDE', '2: PANE', '3: MAP']);
  });

  it('leaves tone maps, lowerCamel maps and .ts files alone', () => {
    const src = [
      "const STATE_TONE = { ok: 'ok', bad: 'bad', running: 'running' };",
      "const COPY = { empty: 'no data yet', soon: 'pending: the next tick' };",
      "const mailTone = { ok: 'text-ok', bad: 'text-bad' };",
      'const COUNTS = { a: 1, b: 2 };'
    ].join('\n');
    expect(classConstantsIn(src)).toEqual([]);
    expect(
      classConstantsIn("const HIDE = { sm: '@max-sm:hidden' };", 'x.ts')
    ).toEqual([]);
  });
});

describe('the Tailwind scale exceptions', () => {
  const root = mkdtempSync(join(tmpdir(), 'tailwind-scale-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'a'));
  writeFileSync(
    join(root, 'a/one.tsx'),
    'const x = <p className="w-[3px] h-[2px]" />;'
  );
  writeFileSync(join(root, 'two.tsx'), 'const x = <p className="p-[1px]" />;');
  writeFileSync(join(root, 'clean.ts'), "const x = cn('p-1');");
  writeFileSync(join(root, 'one.spec.tsx'), 'const x = cn("w-[9px]");');
  const scan = scanScale(root);

  it('scans the sources by their slash name, spec files skipped', () => {
    expect(scan.map((f) => `${f.name} ${f.found.length}`).sort()).toEqual([
      'a/one.tsx 2',
      'clean.ts 0',
      'two.tsx 1'
    ]);
  });

  it('passes when every count matches', () => {
    expect(scaleVerdict(scan, { 'a/one.tsx': 2, 'two.tsx': 1 })).toEqual({
      outside: [],
      grown: [],
      shrunk: []
    });
  });

  it('fails a token in a file outside the list', () => {
    const { outside, grown, shrunk } = scaleVerdict(scan, { 'a/one.tsx': 2 });
    expect(outside.map((f) => f.name)).toEqual(['two.tsx']);
    expect([grown, shrunk]).toEqual([[], []]);
  });

  it('fails a listed file over its count', () => {
    const { outside, grown, shrunk } = scaleVerdict(scan, {
      'a/one.tsx': 1,
      'two.tsx': 1
    });
    expect(grown).toEqual(['a/one.tsx:1: w-[3px]', 'a/one.tsx:1: h-[2px]']);
    expect([outside, shrunk]).toEqual([[], []]);
  });

  it('fails a listed file under its count, at zero or not in the scan', () => {
    const { outside, grown, shrunk } = scaleVerdict(scan, {
      'a/one.tsx': 3,
      'two.tsx': 1,
      'clean.ts': 0,
      'gone.tsx': 1
    });
    expect(shrunk).toEqual(['a/one.tsx: 2', 'clean.ts: 0', 'gone.tsx: 0']);
    expect([outside, grown]).toEqual([[], []]);
  });

  it('reads no inherited key as an exception', () => {
    const { outside } = scaleVerdict(
      [{ name: 'toString', found: ['1: w-[3px]'] }],
      {}
    );
    expect(outside.map((f) => f.name)).toEqual(['toString']);
  });
});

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
