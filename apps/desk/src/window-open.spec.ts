import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// window.open does nothing in the Tauri webview; links go through platform.openUrl
const ROOT = fileURLToPath(new URL('.', import.meta.url));
const ALLOWED = new Set(['platform.ts']);

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sources(join(dir, e.name))
      : /\.tsx?$/.test(e.name) && !/\.spec\.tsx?$/.test(e.name)
        ? [join(dir, e.name)]
        : []
  );

describe('window.open', () => {
  it('is called only by the platform opener', () => {
    const offenders = sources(ROOT)
      .map((file) => relative(ROOT, file).split(sep).join('/'))
      .filter((file) => !ALLOWED.has(file))
      .filter((file) =>
        /\bwindow\.open\s*\(/.test(readFileSync(join(ROOT, file), 'utf8'))
      );
    expect(offenders).toEqual([]);
  });
});
