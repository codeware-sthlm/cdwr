import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';

import { sources } from '@codeware/shared/util/testing/tailwind-scale';
import { describe, expect, it } from 'vitest';

// iOS Safari zooms in on a focused field under 16px, so a desk field keeps
// shadcn's text-base below md and shrinks only from md up
const ROOT = import.meta.dirname;

/** The className literal of each Input or Textarea element, past any arrow prop */
const FIELD = /<(?:Input|Textarea)\b(?:=>|[^>])*?className="([^"]*)"/g;

const fields = sources(ROOT).flatMap((file) =>
  [...readFileSync(file, 'utf8').matchAll(FIELD)].map((m) => ({
    file: relative(ROOT, file).split(sep).join('/'),
    cls: m[1]
  }))
);

/** A text size under 16px that applies below md */
const SMALL = /^(?:sm:|max-sm:|max-md:)?text-(?:xs|sm|\[\d[^\]]*\])$/;

describe('desk field text size', () => {
  it('finds the fields it guards, settings included', () => {
    expect(fields.map((f) => f.file)).toEqual(
      expect.arrayContaining([
        'desk/components/settings.tsx',
        'desk/components/review.tsx',
        'desk/components/gaps.tsx',
        'desk/components/drop.tsx',
        'desk/components/chat-labels.tsx'
      ])
    );
  });

  it('stays at 16px or more below md', () => {
    const offenders = fields
      .filter((f) => f.cls.split(/\s+/).some((c) => SMALL.test(c)))
      .map((f) => `${f.file}: ${f.cls}`);
    expect(offenders).toEqual([]);
  });
});
