import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isUnroutableHeadlessPath } from '@codeware/app-headless/feature/security';

const routesDir = fileURLToPath(new URL('./routes', import.meta.url));

/**
 * The url path of every route file with a dot in it, such as
 * `robots[.]txt.ts`: the bracketed dot is the escape the file router reads as
 * a literal one
 */
const dottedRoutes = readdirSync(routesDir, {
  recursive: true,
  withFileTypes: true
})
  .filter((entry) => entry.isFile())
  .map((entry) => relative(routesDir, join(entry.parentPath, entry.name)))
  .map((file) => file.replace(/\.tsx?$/, ''))
  .filter((route) => route.includes('[.]'))
  .map((route) => `/${route.split(sep).join('/').replaceAll('[.]', '.')}`);

describe('dotted routes', () => {
  it('reads them from disk', () => {
    expect(dottedRoutes).toEqual(
      expect.arrayContaining(['/robots.txt', '/sitemap.xml'])
    );
  });

  it.each(dottedRoutes)('passes %s through the guard', (path) => {
    expect(isUnroutableHeadlessPath(path)).toBe(false);
  });
});
