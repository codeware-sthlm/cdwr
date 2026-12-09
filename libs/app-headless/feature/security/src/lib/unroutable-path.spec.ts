import { SITE_FILES, isUnroutableHeadlessPath } from './unroutable-path';

describe('isUnroutableHeadlessPath', () => {
  it.each([
    '/.env',
    '/.git/config',
    '/wp-config.php',
    '/secrets.yaml',
    '/storage/logs/laravel.log',
    '/posts/x.php',
    '/tours/a/b.json',
    '/%2eenv',
    '/%2Eenv',
    '/robots.txt/',
    '/assets.php',
    '/apis.json',
    '/api/.env',
    '/api/config.json',
    '/assets/.env',
    '/.well-known/openid-configuration'
  ])('refuses %s', (path) => {
    expect(isUnroutableHeadlessPath(path)).toBe(true);
  });

  it.each([
    '/',
    '/about',
    '/posts/my-post',
    '/tours/a/b',
    '/wp-admin',
    '/api/health',
    '/stats/script.js',
    '/_serverFn/abc/a.js',
    '/ROBOTS.TXT',
    ...SITE_FILES
  ])('passes %s on', (path) => {
    expect(isUnroutableHeadlessPath(path)).toBe(false);
  });
});
