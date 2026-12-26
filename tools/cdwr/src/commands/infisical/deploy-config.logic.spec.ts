import { describe, expect, it } from 'vitest';

import {
  APP_FOLDER,
  deployConfig,
  turnstileWarnings
} from './deploy-config.logic';

const PATH = '/tenants/moon/apps/cms';

const secret = (
  secretKey: string,
  secretValue: string,
  secretPath?: string,
  env = false
) => ({
  secretKey,
  secretValue,
  ...(secretPath !== undefined && { secretPath }),
  secretMetadata: env ? [{ key: 'env', value: 'true' }] : []
});

const folder = (secrets: ReturnType<typeof secret>[], path = PATH) => ({
  path,
  secrets
});

describe('deployConfig', () => {
  it('names the source of each key the deploy pushes', () => {
    const result = deployConfig(
      [
        folder([
          secret('DEPLOY_ENABLED', 'true', PATH),
          secret('PAYLOAD_API_KEY', 'own', PATH),
          secret('PUBLIC_URL', 'https://moon.example.com', undefined, true),
          secret('SEO_TITLE', 'Moon', '/tenants/moon', true),
          secret('SENTRY_DSN', 'dsn', '/apps/cms')
        ])
      ],
      'moon',
      'cms'
    );
    expect(result).toEqual({
      deployed: true,
      rows: [
        {
          key: 'PAYLOAD_API_KEY',
          kind: 'secret',
          source: APP_FOLDER,
          value: 'own'
        },
        {
          key: 'PUBLIC_URL',
          kind: 'env',
          source: APP_FOLDER,
          value: 'https://moon.example.com'
        },
        {
          key: 'SENTRY_DSN',
          kind: 'secret',
          source: '/apps/cms',
          value: 'dsn'
        },
        {
          key: 'SEO_TITLE',
          kind: 'env',
          source: '/tenants/moon',
          value: 'Moon'
        }
      ],
      warnings: []
    });
  });

  it('ignores an imported DEPLOY_ENABLED', () => {
    expect(
      deployConfig(
        [
          folder([
            secret('DEPLOY_ENABLED', 'true', '/apps/cms'),
            secret('PAYLOAD_API_KEY', 'own', PATH)
          ])
        ],
        'moon',
        'cms'
      )
    ).toEqual({ deployed: false, reason: 'no DEPLOY_ENABLED secret' });
  });

  it('never lists the folder own DEPLOY_ENABLED', () => {
    const result = deployConfig(
      [
        folder([
          secret('DEPLOY_ENABLED', 'true', PATH),
          secret('DEPLOY_ENABLED', 'false', '/tenants/moon'),
          secret('PAYLOAD_API_KEY', 'own', PATH)
        ])
      ],
      'moon',
      'cms'
    );
    expect(result.deployed && result.rows.map((r) => r.key)).toEqual([
      'PAYLOAD_API_KEY'
    ]);
  });

  it.each([
    [[secret('DEPLOY_ENABLED', 'false', PATH)], 'DEPLOY_ENABLED is not true'],
    [[secret('PAYLOAD_API_KEY', 'own', PATH)], 'no DEPLOY_ENABLED secret'],
    [[], 'the folder holds no secrets']
  ])('says why the deploy skips the folder', (secrets, reason) => {
    expect(deployConfig([folder(secrets)], 'moon', 'cms')).toEqual({
      deployed: false,
      reason
    });
  });

  it('skips a name the deploy cannot build', () => {
    const path = '/tenants/_default/apps/cms';
    expect(
      deployConfig(
        [folder([secret('DEPLOY_ENABLED', 'true', path)], path)],
        '_default',
        'cms'
      )
    ).toEqual({
      deployed: false,
      reason: 'the folder name is not a valid deployment name'
    });
  });

  it('says when the folder does not exist', () => {
    expect(deployConfig([folder([])], 'sun', 'cms')).toEqual({
      deployed: false,
      reason: '/tenants/sun/apps/cms does not exist'
    });
  });

  it('reads headless folders too', () => {
    const path = '/tenants/moon/apps/headless';
    const result = deployConfig(
      [
        folder(
          [
            secret('DEPLOY_ENABLED', 'true', path),
            secret('CMS_URL', 'https://cms', '/apps/headless', true)
          ],
          path
        )
      ],
      'moon',
      'headless'
    );
    expect(result.deployed && result.rows).toEqual([
      {
        key: 'CMS_URL',
        kind: 'env',
        source: '/apps/headless',
        value: 'https://cms'
      }
    ]);
  });

  it('warns on a mixed Turnstile pair', () => {
    const result = deployConfig(
      [
        folder([
          secret('DEPLOY_ENABLED', 'true', PATH),
          secret('TURNSTILE_SITE_KEY', 'site', PATH),
          secret('TURNSTILE_SECRET_KEY', 'shared', '/apps/cms')
        ])
      ],
      'moon',
      'cms'
    );
    expect(result.deployed && result.warnings).toEqual([
      expect.stringContaining('mixed pair')
    ]);
  });
});

describe('an empty secret', () => {
  it('is left out, since the deploy skips it, and warned about', () => {
    const result = deployConfig(
      [
        folder([
          secret('DEPLOY_ENABLED', 'true', PATH),
          secret('PAYLOAD_API_KEY', '', PATH),
          secret('EMPTY_ENV', '', PATH, true)
        ])
      ],
      'moon',
      'cms'
    );
    expect(result.deployed && result.rows.map((r) => r.key)).toEqual([
      'EMPTY_ENV'
    ]);
    expect(result.deployed && result.warnings).toEqual([
      expect.stringContaining('PAYLOAD_API_KEY from app folder is empty')
    ]);
  });

  it('names the import an empty secret came from', () => {
    const result = deployConfig(
      [
        folder([
          secret('DEPLOY_ENABLED', 'true', PATH),
          secret('CORS_URLS', '', '/apps/cms'),
          secret('API_KEY', 'k', PATH)
        ])
      ],
      'moon',
      'cms'
    );
    expect(result.deployed && result.rows.map((r) => r.key)).toEqual([
      'API_KEY'
    ]);
    expect(result.deployed && result.warnings).toEqual([
      expect.stringContaining('CORS_URLS from /apps/cms is empty')
    ]);
  });
});

describe('turnstileWarnings', () => {
  const row = (
    key: string,
    source: string,
    value = 'v',
    kind: 'env' | 'secret' = 'secret'
  ) => ({ key, source, value, kind });

  it('is quiet for headless, which has no Turnstile forms', () => {
    const path = '/tenants/moon/apps/headless';
    const result = deployConfig(
      [
        folder(
          [
            secret('DEPLOY_ENABLED', 'true', path),
            secret('TURNSTILE_SITE_KEY', 'site', '/tenants/moon')
          ],
          path
        )
      ],
      'moon',
      'headless'
    );
    expect(result.deployed && result.warnings).toEqual([]);
  });

  it('counts an empty value as unset', () => {
    expect(
      turnstileWarnings([
        row('TURNSTILE_SITE_KEY', '/tenants/moon'),
        row('TURNSTILE_SECRET_KEY', APP_FOLDER, '')
      ])
    ).toEqual([expect.stringContaining('TURNSTILE_SECRET_KEY is not set')]);
  });

  it('reads a key pushed as both env and secret from its secret', () => {
    expect(
      turnstileWarnings([
        row('TURNSTILE_SECRET_KEY', '/tenants/moon', 'e', 'env'),
        row('TURNSTILE_SECRET_KEY', APP_FOLDER),
        row('TURNSTILE_SITE_KEY', APP_FOLDER)
      ])
    ).toEqual([]);
  });

  it('names the root folder as /', () => {
    const result = deployConfig(
      [
        folder([
          secret('DEPLOY_ENABLED', 'true', PATH),
          secret('SHARED', 'x', '/')
        ])
      ],
      'moon',
      'cms'
    );
    expect(result.deployed && result.rows[0]?.source).toBe('/');
  });

  it('is quiet for a pair from one source, or no pair', () => {
    expect(
      turnstileWarnings([
        row('TURNSTILE_SITE_KEY', '/apps/cms'),
        row('TURNSTILE_SECRET_KEY', '/apps/cms')
      ])
    ).toEqual([]);
    expect(turnstileWarnings([row('OTHER', APP_FOLDER)])).toEqual([]);
  });

  it('names both sources of a mixed pair', () => {
    const [warning] = turnstileWarnings([
      row('TURNSTILE_SITE_KEY', APP_FOLDER),
      row('TURNSTILE_SECRET_KEY', '/apps/cms')
    ]);
    expect(warning).toContain(`TURNSTILE_SITE_KEY comes from ${APP_FOLDER}`);
    expect(warning).toContain('TURNSTILE_SECRET_KEY from /apps/cms');
  });

  it('names the missing half', () => {
    expect(
      turnstileWarnings([row('TURNSTILE_SECRET_KEY', APP_FOLDER)])
    ).toEqual([expect.stringContaining('TURNSTILE_SITE_KEY is not set')]);
  });
});
