import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';

import {
  classConstantsIn,
  scaleSpec,
  sources
} from '@codeware/shared/util/testing/tailwind-scale';
import { describe, expect, it } from 'vitest';

// A value the scale lacks is added to the theme in styles.css and used by its name. The exceptions
// are old views not yet rebuilt, with the number of arbitrary values each still holds.
scaleSpec(import.meta.dirname, {
  'desk/components/settings.tsx': 3,
  'desk/components/sheet.tsx': 22
});

const ROOT = import.meta.dirname;

describe('the class constants', () => {
  it('has no UPPER_CASE constant of classes', () => {
    expect(
      sources(ROOT).flatMap((file) =>
        classConstantsIn(readFileSync(file, 'utf8'), file).map(
          (x) => `${relative(ROOT, file).split(sep).join('/')}:${x}`
        )
      ),
      'Draw the classes in a small component named for what it is, or put them on the one element that uses them'
    ).toEqual([]);
  });

  it('takes a constant of classes for one, and copy, selectors and keys for none', () => {
    const src = [
      "const ROW = 'flex items-start gap-4 border-t py-3';",
      "export const GAP = 'mr-1.5';",
      'const LIST = `@container flex ${OWN}`;',
      "const FLEX = 'flex';",
      "const NOTE_TEXT = 'No activity yet. The scheduler publishes it after its next run.';",
      'const CONTROLS = \'button, a[href], [role="tab"]\';',
      'const BADGE = \'[data-slot="badge"]\';',
      "const ANY = 'any';",
      "const EMPTY = 'no data yet';",
      "const PENDING = 'pending: the next tick';",
      "const PHONE = '(max-width: 600px)';",
      "const row = 'flex items-start gap-4';",
      "const X = cn('flex gap-2');",
      "const HIDE = { host: '@max-4xl:hidden', pr: '@max-xl:hidden' } as const;",
      "const STATE_TONE = { ok: 'ok', bad: 'bad' };",
      "const hide = { host: '@max-4xl:hidden' };"
    ].join('\n');
    expect(classConstantsIn(src)).toEqual([
      '1: ROW',
      '2: GAP',
      '3: LIST',
      '4: FLEX',
      '14: HIDE'
    ]);
    expect(classConstantsIn(src, 'x.ts')).toEqual([]);
  });
});
