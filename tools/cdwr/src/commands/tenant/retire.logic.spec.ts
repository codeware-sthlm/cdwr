import { describe, expect, it } from 'vitest';

import {
  type RetireFacts,
  otherPreviewApps,
  retireNext,
  retireNotes,
  retireNothing,
  retireSteps,
  teamDeletable,
  tenantAppNames
} from './retire.logic';

const configAppNames = ['cdwr-cms', 'cdwr-headless'];
const listed = [
  'cdwr-cms',
  'cdwr-cms-acme',
  'cdwr-headless-acme',
  'cdwr-cms-acme-two',
  'cdwr-cms-two',
  'cdwr-cms-pr-12-acme',
  'cdwr-headless-pr-12-acme',
  'cdwr-cms-pr-13-acme',
  'cdwr-cms-pr-12-two'
];

describe('tenantAppNames', () => {
  const base = {
    environment: 'production' as const,
    deployment: 'acme' as string | null,
    configAppNames,
    pullRequest: undefined as number | undefined,
    listed
  };

  it.each([
    ['development lists none', { environment: 'development' as const }, []],
    ['a null deployment lists none', { deployment: null }, []],
    ['an empty deployment lists none, not the host', { deployment: '' }, []],
    [
      'preview without a pull request lists none',
      { environment: 'preview' as const },
      []
    ],
    [
      'preview picks its own pull request only',
      { environment: 'preview' as const, pullRequest: 12 },
      ['cdwr-cms-pr-12-acme', 'cdwr-headless-pr-12-acme']
    ],
    [
      'production ignores pull request apps',
      {},
      ['cdwr-cms-acme', 'cdwr-headless-acme']
    ],
    [
      'deployment two does not match a longer name',
      { deployment: 'two' },
      ['cdwr-cms-two']
    ]
  ])('%s', (_name, overrides, expected) => {
    expect(tenantAppNames({ ...base, ...overrides })).toEqual(expected);
  });

  it('keeps only apps that are listed', () => {
    expect(tenantAppNames({ ...base, listed: ['cdwr-cms-acme'] })).toEqual([
      'cdwr-cms-acme'
    ]);
  });
});

describe('otherPreviewApps', () => {
  it('excludes its own pull request and other deployments', () => {
    expect(
      otherPreviewApps({
        deployment: 'acme',
        configAppNames,
        pullRequest: 12,
        listed
      })
    ).toEqual(['cdwr-cms-pr-13-acme']);
  });

  it('counts every pull request when there is none', () => {
    expect(
      otherPreviewApps({
        deployment: 'acme',
        configAppNames,
        pullRequest: undefined,
        listed
      })
    ).toEqual([
      'cdwr-cms-pr-12-acme',
      'cdwr-cms-pr-13-acme',
      'cdwr-headless-pr-12-acme'
    ]);
  });

  it('escapes the deployment in the pattern', () => {
    expect(
      otherPreviewApps({
        deployment: 'a.b',
        configAppNames,
        pullRequest: 1,
        listed: ['cdwr-cms-pr-2-a.b', 'cdwr-cms-pr-2-axb']
      })
    ).toEqual(['cdwr-cms-pr-2-a.b']);
  });
});

describe('teamDeletable', () => {
  it.each([
    [[], null, true],
    [[{ id: 'w1' }], 'w1', true],
    [[{ id: 'w1' }, { id: 'w2' }], 'w1', false],
    [[{ id: 'w2' }], null, false],
    [[], 'w1', true]
  ])('%j with %s is %s', (websites, websiteId, expected) => {
    expect(teamDeletable(websites, websiteId)).toBe(expected);
  });
});

const facts = (overrides: Partial<RetireFacts> = {}): RetireFacts => ({
  environment: 'production',
  tenant: {
    name: 'Acme AB',
    slug: 'acme',
    deployment: 'acme',
    domains: [
      { hostname: 'acme.se', app: 'cms', isPrimary: true },
      { hostname: 'www.acme.se', app: 'cms', isPrimary: false }
    ]
  },
  apps: ['cdwr-cms-acme', 'cdwr-headless-acme'],
  folder: [
    { path: '/tenants/acme/apps/cms', secrets: 3 },
    { path: '/tenants/acme/apps/headless', secrets: 1 }
  ],
  folderKeptFor: [],
  stats: { action: 'delete', websiteId: 'w1', teamId: 't1' },
  ...overrides
});

describe('retireNothing', () => {
  it.each([null, ''])('says retired for deployment %j', (deployment) => {
    const f = facts();
    expect(retireNothing({ ...f, tenant: { ...f.tenant, deployment } })).toBe(
      'acme has no deployment in production; already retired'
    );
  });

  it('has nothing to say when a deployment is set', () => {
    expect(retireNothing(facts())).toBeUndefined();
  });
});

describe('retireSteps', () => {
  it('orders folder, apps, statistics, then the field', () => {
    expect(retireSteps(facts())).toEqual([
      'Delete /tenants/acme in production, with everything below it',
      '/tenants/acme/apps/cms (3 secret(s))',
      '/tenants/acme/apps/headless (1 secret(s))',
      'Destroy Fly app cdwr-cms-acme',
      'Destroy Fly app cdwr-headless-acme',
      'Delete Umami website w1 and its statistics',
      'Delete Umami team t1',
      "Clear the deployment name 'acme' and the statistics ids"
    ]);
  });

  it('is only the field clear for a demo-like workspace', () => {
    expect(
      retireSteps(facts({ apps: [], folder: null, stats: { action: 'none' } }))
    ).toEqual(["Clear the deployment name 'acme'"]);
  });

  it('keeps the folder while other pull requests use it', () => {
    const steps = retireSteps(
      facts({ environment: 'preview', folderKeptFor: ['cdwr-cms-pr-13-acme'] })
    );
    expect(steps.some((step) => step.startsWith('Delete /tenants'))).toBe(
      false
    );
  });

  it('skips statistics that are already gone', () => {
    expect(
      retireSteps(
        facts({
          apps: [],
          folder: null,
          stats: { action: 'delete', websiteId: null, teamId: 't1' }
        })
      )
    ).toEqual([
      'Delete Umami team t1',
      "Clear the deployment name 'acme' and the statistics ids"
    ]);
  });

  it('clears the ids only outside production', () => {
    expect(
      retireSteps(
        facts({ apps: [], folder: null, stats: { action: 'clear-only' } })
      )
    ).toEqual(["Clear the deployment name 'acme' and the statistics ids"]);
  });
});

describe('retireNotes', () => {
  const closing =
    'The workspace itself stays; delete it in the admin afterwards';

  it('warns about the statistics and closes with the workspace', () => {
    expect(retireNotes(facts())).toEqual([
      "The website's statistics cannot be recovered",
      closing
    ]);
  });

  it('says why the folder stays', () => {
    expect(
      retireNotes(
        facts({
          environment: 'preview',
          folderKeptFor: ['cdwr-cms-pr-13-acme', 'cdwr-cms-pr-14-acme'],
          stats: { action: 'clear-only' }
        })
      )
    ).toEqual([
      '/tenants/acme stays in preview: cdwr-cms-pr-13-acme, cdwr-cms-pr-14-acme still use it',
      'The statistics ids are cleared; Umami is only touched on production',
      closing
    ]);
  });

  it('explains development', () => {
    expect(
      retireNotes(
        facts({
          environment: 'development',
          apps: [],
          stats: { action: 'none' }
        })
      )
    ).toEqual([
      'Development has no Fly apps; only the folder and the field are retired',
      closing
    ]);
  });

  it('notes a missing folder and no apps', () => {
    expect(
      retireNotes(facts({ apps: [], folder: null, stats: { action: 'none' } }))
    ).toEqual([
      '/tenants/acme is not in production',
      'No Fly apps run for acme',
      closing
    ]);
  });
});

describe('retireNext', () => {
  it('lists DNS records, then the workspace', () => {
    expect(retireNext(facts())).toEqual([
      'Remove the DNS record for acme.se at the registrar',
      'Remove the DNS record for www.acme.se at the registrar',
      "Delete the workspace 'Acme AB' in the admin"
    ]);
  });
});
