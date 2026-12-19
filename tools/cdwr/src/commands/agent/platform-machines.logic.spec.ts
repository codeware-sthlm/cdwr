import { refreshMachines } from './platform-machines.logic';
import { failed, ok } from './platform.logic';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const AT = '2026-12-07T10:00:00.000Z';

const stored = () => [
  {
    key: '_shared',
    apps: [
      {
        app: 'cdwr-cms',
        kind: 'cms',
        behind: false,
        health: { ok: true },
        machines: [
          {
            id: 'm1',
            state: 'started',
            region: 'arn',
            memoryMb: 512,
            image: 'x',
            sha: OLD,
            version: 'cms-1.0.0'
          }
        ]
      },
      'not an app',
      { name: 'no app field' }
    ]
  },
  { key: 'acme', apps: [{ app: 'cdwr-cms-acme', machines: null }] },
  { key: 'empty', apps: null }
];

const machine = (id: string, sha: string) => ({
  id,
  state: 'started',
  region: 'arn',
  config: { env: { GIT_SHA: sha } }
});

describe('refreshMachines', () => {
  it('replaces machines, stamps machinesAt and keeps the other fields', () => {
    const result = refreshMachines(
      stored(),
      { 'cdwr-cms': ok([machine('m1', OLD)]) },
      AT
    );
    expect(result.read).toEqual(['cdwr-cms']);
    expect(result.rows).toHaveLength(1);
    const apps = result.rows[0]?.apps as Record<string, unknown>[];
    expect(apps[0]).toMatchObject({
      app: 'cdwr-cms',
      kind: 'cms',
      behind: false,
      health: { ok: true },
      machinesAt: AT,
      machines: [{ id: 'm1', state: 'started', sha: OLD }]
    });
    expect(apps[1]).toBe('not an app');
    expect(apps[2]).toEqual({ name: 'no app field' });
  });

  it('leaves a preview app as stored', () => {
    const preview = { app: 'cdwr-cms-pr-12', preview: 12, machines: [] };
    const result = refreshMachines(
      [{ key: '_shared', apps: [preview] }],
      { 'cdwr-cms-pr-12': ok([machine('m1', OLD)]) },
      AT
    );
    expect(result.rows).toEqual([]);
    expect(result.read).toEqual([]);
  });

  it('carries the version for the same commit and none for a new one', () => {
    const result = refreshMachines(
      stored(),
      { 'cdwr-cms': ok([machine('m1', OLD), machine('m2', NEW)]) },
      AT
    );
    const app = result.rows[0]?.apps[0] as {
      machines: { id: string; version: string | null }[];
    };
    expect(app.machines.map((m) => [m.id, m.version])).toEqual([
      ['m1', 'cms-1.0.0'],
      ['m2', null]
    ]);
    // a new commit leaves behind unknown until the full read
    expect(app).toMatchObject({ behind: null });
  });

  it('leaves an app whose reading failed and reports why', () => {
    const result = refreshMachines(
      stored(),
      { 'cdwr-cms-acme': failed('cdwr-cms-acme was not found') },
      AT
    );
    expect(result.rows).toEqual([]);
    expect(result.read).toEqual([]);
    expect(result.errors).toEqual({
      'cdwr-cms-acme': 'cdwr-cms-acme was not found'
    });
  });

  it('omits a row none of whose apps was replaced', () => {
    const result = refreshMachines(
      stored(),
      { 'cdwr-cms-acme': ok([machine('m9', NEW)]) },
      AT
    );
    expect(result.rows.map((r) => r.key)).toEqual(['acme']);
  });
});
