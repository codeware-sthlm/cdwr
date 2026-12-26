import { readFileSync } from 'node:fs';

import {
  type DeployEntry,
  deployResultRows,
  failedApps,
  isPreviewRun,
  parseDeployEntries,
  stillServingVerdict
} from './platform.logic';

const AT = '2026-12-26T10:00:00.000Z';
const RUN = { runId: 51864122801, runAttempt: 1 };

const fixtureEntries = (): DeployEntry[] =>
  parseDeployEntries(
    JSON.parse(
      readFileSync(
        new URL('./__fixtures__/deploy-run-51864122801.json', import.meta.url),
        'utf8'
      )
    )
  );

describe('deployResultRows', () => {
  it('turns the old-shape artifact of run 51864122801 into six deployed rows and one failed', () => {
    const rows = deployResultRows(RUN, fixtureEntries(), AT, {
      'cdwr-cms-ks-vininfo': true
    });
    expect(rows.filter((r) => r.outcome === 'deployed')).toHaveLength(6);
    expect(rows.filter((r) => r.outcome === 'failed')).toEqual([
      {
        run_id: 51864122801,
        run_attempt: 1,
        name: 'cms (ks-vininfo)',
        app: 'cdwr-cms-ks-vininfo',
        tenant: 'ks-vininfo',
        project: 'cms',
        outcome: 'failed',
        failure_class: 'transient',
        error_line: 'Error: Name has already been taken',
        still_serving: true,
        checked_at: AT
      }
    ]);
  });

  it('gives a deployed row its app, project and the tenant of its label', () => {
    const rows = deployResultRows(RUN, fixtureEntries(), AT, {});
    expect(rows.find((r) => r.name === 'cms')).toMatchObject({
      app: 'cdwr-cms',
      tenant: null,
      project: 'cms',
      outcome: 'deployed',
      failure_class: null,
      error_line: null,
      still_serving: null
    });
    expect(rows.find((r) => r.name === 'cms (cdwr-io)')).toMatchObject({
      app: 'cdwr-cms-cdwr-io',
      tenant: 'cdwr-io'
    });
  });

  it('keeps the reason of a skipped project as its error line', () => {
    const rows = deployResultRows(
      RUN,
      [
        { action: 'skipped', appOrProject: 'cms (acme)', reason: 'not enabled' }
      ],
      AT,
      {}
    );
    expect(rows).toEqual([
      {
        run_id: RUN.runId,
        run_attempt: 1,
        name: 'cms (acme)',
        app: null,
        tenant: 'acme',
        project: 'cms',
        outcome: 'skipped',
        failure_class: null,
        error_line: 'not enabled',
        still_serving: null,
        checked_at: AT
      }
    ]);
  });

  it('takes the new fields of a failed entry as they are and leaves the old ones unused', () => {
    const rows = deployResultRows(
      RUN,
      [
        {
          action: 'failed',
          appOrProject: 'headless (acme)',
          error: 'Error: health probe failed',
          failureClass: 'needs-fix',
          errorLine: 'the line',
          app: 'cdwr-headless-acme',
          projectName: 'headless',
          tenant: 'acme'
        }
      ],
      AT,
      { 'cdwr-headless-acme': false }
    );
    expect(rows).toMatchObject([
      {
        name: 'headless (acme)',
        app: 'cdwr-headless-acme',
        project: 'headless',
        tenant: 'acme',
        failure_class: 'needs-fix',
        error_line: 'the line',
        still_serving: false
      }
    ]);
  });

  it('classifies an old failed entry from its error', () => {
    const [row] = deployResultRows(
      RUN,
      [
        {
          action: 'failed',
          appOrProject: 'cms',
          error: 'Error: health probe failed'
        }
      ],
      AT,
      {}
    );
    expect(row).toMatchObject({
      failure_class: 'needs-fix',
      error_line: 'Error: health probe failed',
      app: null,
      still_serving: null
    });
  });

  describe('the app of an old failed entry', () => {
    const failedEntry = (appOrProject: string): DeployEntry => ({
      action: 'failed',
      appOrProject,
      error: 'Error: x'
    });
    const deployed = (app: string, name: string, projectName: string) =>
      ({ action: 'deploy', app, name, projectName, url: '' }) as DeployEntry;

    it('comes from a sibling with a tenant', () => {
      const entries = [
        deployed('cdwr-cms-acme', 'cms (acme)', 'cms'),
        failedEntry('cms (beta)')
      ];
      expect(deployResultRows(RUN, entries, AT, {})[1]?.app).toBe(
        'cdwr-cms-beta'
      );
    });

    it('comes from the host as sibling, for a tenant and for the host itself', () => {
      const entries = [
        deployed('cdwr-cms', 'cms', 'cms'),
        failedEntry('cms (beta)')
      ];
      expect(deployResultRows(RUN, entries, AT, {})[1]?.app).toBe(
        'cdwr-cms-beta'
      );
      const host = [
        deployed('cdwr-cms-acme', 'cms (acme)', 'cms'),
        failedEntry('cms')
      ];
      expect(deployResultRows(RUN, host, AT, {})[1]?.app).toBe('cdwr-cms');
    });

    it('is null with no sibling of the same project', () => {
      const entries = [
        deployed('cdwr-headless-acme', 'headless (acme)', 'headless'),
        failedEntry('cms (beta)')
      ];
      const [, row] = deployResultRows(RUN, entries, AT, {
        'cdwr-cms-beta': true
      });
      expect(row?.app).toBeNull();
      expect(row?.still_serving).toBeNull();
    });
  });

  it('keeps the last of two entries of one name', () => {
    const rows = deployResultRows(
      RUN,
      [
        { action: 'failed', appOrProject: 'cms (a)', error: 'Error: first' },
        { action: 'skipped', appOrProject: 'cms (a)', reason: 'again' },
        { action: 'destroy' }
      ],
      AT,
      {}
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ outcome: 'skipped', error_line: 'again' });
  });

  it('gives a failed row no still-serving answer that was not checked', () => {
    const [row] = deployResultRows(
      RUN,
      [
        {
          action: 'failed',
          appOrProject: 'cms',
          error: 'Error: x',
          app: 'cdwr-cms'
        }
      ],
      AT,
      {}
    );
    expect(row?.still_serving).toBeNull();
  });
});

describe('failedApps', () => {
  it('lists the apps of failed entries, derived ones included', () => {
    expect(failedApps(fixtureEntries())).toEqual(['cdwr-cms-ks-vininfo']);
  });
});

describe('isPreviewRun', () => {
  const deploy = (app: string): DeployEntry => ({
    action: 'deploy',
    app,
    name: 'cms',
    projectName: 'cms'
  });

  it('tells a preview run by its pr apps, a tenant suffix included', () => {
    expect(isPreviewRun([deploy('cdwr-cms-pr-12')])).toBe(true);
    expect(isPreviewRun([deploy('cdwr-cms-pr-12-moon')])).toBe(true);
  });

  it('reads the production fixture, and a tenant named like pr, as production', () => {
    expect(isPreviewRun(fixtureEntries())).toBe(false);
    expect(isPreviewRun([deploy('cdwr-cms-pricing')])).toBe(false);
  });
});

describe('parseDeployEntries', () => {
  it('leaves out an entry of an unknown shape and lets extra fields pass', () => {
    const entries = parseDeployEntries([
      { action: 'skipped', appOrProject: 'a', reason: 'r', extra: 1 },
      { action: 'mystery' },
      'text'
    ]);
    expect(entries).toHaveLength(1);
  });

  it('throws for something that is no array', () => {
    expect(() => parseDeployEntries({})).toThrow();
  });
});

describe('stillServingVerdict', () => {
  const sha = 'a'.repeat(40);
  const old = 'b'.repeat(40);
  const probe = (status: number | null) => ({
    ok: status === 200,
    status,
    ms: 5
  });

  it('is true for an answered probe and a started machine on an older commit', () => {
    expect(
      stillServingVerdict({
        runSha: sha,
        machines: [{ state: 'started', sha: old }],
        probe: probe(200)
      })
    ).toBe(true);
  });

  it('counts a suspended or stopped machine as one that can wake', () => {
    for (const state of ['suspended', 'stopped']) {
      expect(
        stillServingVerdict({
          runSha: sha,
          machines: [{ state, sha: old }],
          probe: probe(200)
        })
      ).toBe(true);
    }
  });

  it('is false when the probe did not answer 200', () => {
    expect(
      stillServingVerdict({
        runSha: sha,
        machines: [{ state: 'started', sha: old }],
        probe: probe(502)
      })
    ).toBe(false);
  });

  it('is false when no machine can serve', () => {
    expect(
      stillServingVerdict({
        runSha: sha,
        machines: [{ state: 'failed', sha: old }],
        probe: probe(200)
      })
    ).toBe(false);
    expect(
      stillServingVerdict({ runSha: sha, machines: [], probe: probe(200) })
    ).toBe(false);
  });

  it('is false when a machine already runs the run commit, short or in other case', () => {
    expect(
      stillServingVerdict({
        runSha: sha,
        machines: [
          { state: 'started', sha: old },
          { state: 'started', sha }
        ],
        probe: probe(200)
      })
    ).toBe(false);
    expect(
      stillServingVerdict({
        runSha: sha,
        machines: [{ state: 'started', sha: 'A'.repeat(7) }],
        probe: probe(200)
      })
    ).toBe(false);
  });

  it('does not take a machine with no known commit for the run commit', () => {
    expect(
      stillServingVerdict({
        runSha: sha,
        machines: [{ state: 'started', sha: null }],
        probe: probe(200)
      })
    ).toBe(true);
  });
});
