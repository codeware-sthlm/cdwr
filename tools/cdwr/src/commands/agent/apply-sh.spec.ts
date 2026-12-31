import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

// The apply list lives in apply.sh, which run.sh sources; the helpers it calls (desk_cdwr, watch,
// watch_err) stay in run.sh
const APPLY = readFileSync(
  fileURLToPath(new URL('../../../agent-queue/apply.sh', import.meta.url)),
  'utf8'
);
const SCRIPT = readFileSync(
  fileURLToPath(new URL('../../../agent-queue/run.sh', import.meta.url)),
  'utf8'
);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

// The apply list: the items of a merged PR's hand-off comment that the scheduler applies itself
describe('apply.sh apply list', () => {
  const fn = (name: string) =>
    `${APPLY}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  const AQ = fileURLToPath(new URL('../../../agent-queue', import.meta.url));
  requireTools('zsh', 'jq');
  const SHA = 'a'.repeat(40);
  const TAG = `sha-${'b'.repeat(40)}`;
  const MIGRATION =
    'tools/cdwr/agent-queue/supabase/migrations/20261120120000_applied_migrations.sql';
  let home: string;

  // apply_app and apply_secret_key are one-line functions
  const ONE_LINERS = ['apply_app', 'apply_secret_key'].map(
    (name) =>
      APPLY.match(new RegExp(`^${name}\\(\\) \\{.*\\}$`, 'm'))?.[0] ?? ''
  );
  const FNS = [
    'apply_secret_argv',
    'apply_argv',
    'apply_cdwr',
    'apply_deploy_state',
    'apply_self_deploy',
    'apply_nuc',
    'apply_item',
    'apply_tick',
    'apply_list',
    'apply_save',
    'apply_retry_pass',
    'apply_lists',
    'desk_cdwr',
    'desk_platform_on',
    'watch',
    'watch_err'
  ]
    .map(fn)
    .concat(ONE_LINERS);

  const write = (name: string, content: string, mode?: number) => {
    mkdirSync(join(home, name, '..'), { recursive: true });
    writeFileSync(join(home, name), content);
    if (mode) chmodSync(join(home, name), mode);
  };
  const file = (name: string) =>
    existsSync(join(home, name))
      ? readFileSync(join(home, name), 'utf8').trim()
      : null;
  const lines = (name: string) =>
    (file(name) ?? '').split('\n').filter(Boolean);

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'apply-list-'));
    write(
      'nx.json',
      JSON.stringify({ release: { groups: { apps: { projects: ['cms'] } } } })
    );
    mkdirSync(
      join(home, 'tools/cdwr/agent-queue/supabase/functions/desk-notify'),
      { recursive: true }
    );
    mkdirSync(join(home, 'tools/cdwr/agent-queue/supabase/functions/_shared'), {
      recursive: true
    });
    // Fakes for cdwr (node) and git; their answers are files in the temp home
    write(
      'bin/node',
      [
        '#!/bin/sh',
        `echo "$*" >> "${home}/node.calls"`,
        'case "$*" in',
        `  *--dry-run*) cat "${home}/dry.json" ;;`,
        `  *) cat "${home}/real.json"; exit $(cat "${home}/node.rc") ;;`,
        'esac'
      ].join('\n'),
      0o755
    );
    write(
      'bin/git',
      [
        '#!/bin/sh',
        'case "$*" in',
        `  *"diff --quiet"*) exit $(cat "${home}/git.diff.rc") ;;`,
        `  *"status --porcelain"*) cat "${home}/git.status" 2>/dev/null; exit 0 ;;`,
        `  *" HEAD") exit $(cat "${home}/git.head.rc") ;;`,
        `  *) exit $(cat "${home}/git.tag.rc") ;;`,
        'esac'
      ].join('\n'),
      0o755
    );
    write('dry.json', '{}');
    write('real.json', '{}');
    write('node.rc', '0');
    write('git.head.rc', '0');
    write('git.tag.rc', '0');
    write('git.diff.rc', '0');
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const run = (
    body: string[],
    env: Record<string, string> = {},
    stubs: string[] = []
  ) =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${home}"; REPO="${home}"; LOGS="${home}"; SCRATCH="${home}"; WATCH_DIR="${AQ}"; APPLY_WAIT_SECS=10800`,
          'telemetry_host() { print -r -- nuc; }',
          ...FNS,
          ...stubs,
          ...body
        ].join('\n')
      ],
      {
        encoding: 'utf8',
        env: {
          PATH: `${join(home, 'bin')}:${process.env['PATH'] ?? ''}`,
          HOME: home,
          ...env
        }
      }
    );

  const item = (
    kind: string,
    args: string[],
    extra: Record<string, unknown> = {}
  ) => ({
    spec: [kind, ...args].join(' '),
    kind,
    args,
    afterDeploy: false,
    status: 'pending',
    ...extra
  });

  describe('apply_argv', () => {
    const argv = (kind: string, args: (string | number)[]) => {
      const r = run(
        ['apply_argv "$ITEM"; print -r -- "rc=$?"'],
        { ITEM: JSON.stringify({ kind, args }) },
        []
      );
      const out = r.stdout.trimEnd().split('\n');
      return { rc: out.pop(), out };
    };

    it.each([
      ['restart', ['cdwr-cms'], ['fly', 'restart', 'cdwr-cms']],
      [
        'restart',
        ['cdwr-headless-moon'],
        ['fly', 'restart', 'cdwr-headless-moon']
      ],
      ['restart', ['cdwr-cms-acme'], ['fly', 'restart', 'cdwr-cms-acme']],
      [
        'scale',
        ['cdwr-headless-moon', '2'],
        ['fly', 'scale', 'cdwr-headless-moon', '2']
      ],
      [
        'deploy-workflow',
        ['cms', 'production'],
        ['fly', 'deploy', 'cms', '--env', 'production']
      ],
      [
        'supabase-migration',
        [MIGRATION],
        ['agent', 'supabase-migrate', MIGRATION]
      ],
      [
        'supabase-function',
        ['desk-notify'],
        ['agent', 'supabase-function', 'desk-notify']
      ],
      ['agent-deploy', [], []],
      [
        'secret-copy',
        ['production', '/apps/cms', 'DATABASE_URL', 'DIRECT_DATABASE_URL'],
        [
          'infisical',
          'copy-secret',
          '--env',
          'production',
          '--folder',
          '/apps/cms',
          '--from',
          'DATABASE_URL',
          '--to',
          'DIRECT_DATABASE_URL'
        ]
      ],
      [
        'secret-rewrite',
        [
          'production',
          '/apps/cms',
          'DATABASE_URL',
          'host=aws-0-eu-central-1.pooler.supabase.com',
          'port=6543',
          'user=postgres.abcdefgh'
        ],
        [
          'infisical',
          'rewrite-url',
          '--env',
          'production',
          '--folder',
          '/apps/cms',
          '--key',
          'DATABASE_URL',
          '--host',
          'aws-0-eu-central-1.pooler.supabase.com',
          '--port',
          '6543',
          '--user',
          'postgres.abcdefgh'
        ]
      ],
      [
        'secret-rewrite',
        ['preview', '/tenants/acme/apps/cms', 'DATABASE_URL', 'port=6543'],
        [
          'infisical',
          'rewrite-url',
          '--env',
          'preview',
          '--folder',
          '/tenants/acme/apps/cms',
          '--key',
          'DATABASE_URL',
          '--port',
          '6543'
        ]
      ],
      [
        'secret-set',
        ['production', '/apps/cms', 'DATABASE_POOL_MAX', '4'],
        [
          'infisical',
          'set-config',
          '--env',
          'production',
          '--folder',
          '/apps/cms',
          '--key',
          'DATABASE_POOL_MAX',
          '--value',
          '4'
        ]
      ],
      [
        'secret-set',
        ['production', '/apps/cms', 'POOL', 'https://a.b/path'],
        [
          'infisical',
          'set-config',
          '--env',
          'production',
          '--folder',
          '/apps/cms',
          '--key',
          'POOL',
          '--value',
          'https://a.b/path'
        ]
      ],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DATABASE_URL', 'port=6543'],
        [
          'infisical',
          'rewrite-url',
          '--env',
          'production',
          '--folder',
          '/apps/cms',
          '--key',
          'DATABASE_URL',
          '--port',
          '6543'
        ]
      ],
      [
        'secret-set',
        ['production', '/apps/cms', 'PUBLIC_URL', 'https://example.com/a@b'],
        [
          'infisical',
          'set-config',
          '--env',
          'production',
          '--folder',
          '/apps/cms',
          '--key',
          'PUBLIC_URL',
          '--value',
          'https://example.com/a@b'
        ]
      ],
      ['nuc-install', [], []]
    ])('prints the argv of %s %j', (kind, args, expected) => {
      const r = argv(kind, args);
      expect(r.rc).toBe('rc=0');
      expect(r.out).toEqual(expected);
    });

    it.each([
      ['restart', ['cdwr-agent']],
      ['restart', ['cdwr-builder']],
      ['restart', ['cdwr-cms;rm']],
      ['restart', ['-a']],
      ['restart', []],
      ['restart', ['cdwr-cms', 'extra']],
      ['scale', ['cdwr-cms', '0']],
      ['scale', ['cdwr-cms', '5']],
      ['scale', ['cdwr-cms']],
      ['scale', ['cdwr-agent', '2']],
      ['deploy-workflow', ['web', 'production']],
      ['deploy-workflow', ['cms', 'preview']],
      ['deploy-workflow', ['cms']],
      [
        'supabase-migration',
        ['tools/cdwr/agent-queue/other/20261120120000_x.sql']
      ],
      [
        'supabase-migration',
        ['tools/cdwr/agent-queue/supabase/migrations/../20261120120000_x.sql']
      ],
      [
        'supabase-migration',
        ['tools/cdwr/agent-queue/supabase/migrations/2026_x.sql']
      ],
      ['supabase-migration', []],
      ['supabase-function', ['_shared']],
      ['supabase-function', ['missing']],
      ['supabase-function', []],
      ['agent-deploy', ['x']],
      ['frobnicate', []],
      ['secret-copy', ['development', '/apps/cms', 'A_B', 'C_D']],
      ['secret-copy', ['production', '/agent-queue', 'A_B', 'C_D']],
      ['secret-copy', ['production', '/apps/cms', 'A_B']],
      ['secret-copy', ['production', '/apps/cms', 'DEPLOY_ENABLED', 'C_D']],
      ['secret-copy', ['production', '/apps/cms', 'A_B', 'SITE_GATE_PASSWORD']],
      ['secret-copy', ['production', '/apps/cms', 'a_b', 'C_D']],
      ['secret-copy', ['production', '/apps/Cms', 'A_B', 'C_D']],
      ['secret-copy', ['production', '/tenants/x/cms', 'A_B', 'C_D']],
      ['secret-rewrite', ['production', '/apps/cms', 'DATABASE_URL']],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DATABASE_URL', 'password=x']
      ],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DATABASE_URL', 'port=1', 'port=2']
      ],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DATABASE_URL', 'port=65536']
      ],
      ['secret-rewrite', ['production', '/apps/cms', 'DATABASE_URL', 'port=0']],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DATABASE_URL', 'host=a b']
      ],
      [
        'secret-rewrite',
        [
          'production',
          '/apps/cms',
          'DATABASE_URL',
          'host=a',
          'port=1',
          'user=u',
          'x=y'
        ]
      ],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DEPLOY_ENABLED', 'port=1']
      ],
      ['secret-set', ['production', '/apps/cms', 'API_TOKEN', '4']],
      ['secret-set', ['production', '/apps/cms', 'ADMIN_PASSWORD', 'true']],
      ['secret-set', ['production', '/apps/cms', 'SIGNING_KEY', '4']],
      ['secret-set', ['production', '/apps/cms', 'HOOK_SECRET', 'true']],
      ['secret-set', ['production', '/apps/cms', 'DEPLOY_ENABLED', 'true']],
      ['secret-set', ['production', '/apps/cms', 'X_URL', 'https://u:p@h/x']],
      ['secret-set', ['production', '/apps/cms', 'X_URL', 'https://u@h']],
      ['secret-set', ['production', '/apps/cms', 'X_URL', '4']],
      ['secret-set', ['production', '/apps/cms', 'X_URL', 'http://h']],
      ['secret-set', ['production', '/apps/cms', 'X_LEVEL', 'verbose']],
      ['secret-set', ['production', '/apps/cms', 'X_LEVEL', '4 5']],
      ['secret-set', ['production', '/apps/cms', 'X_LEVEL']],
      [
        'secret-rewrite',
        ['production', '/apps/cms', 'DATABASE_URL', 'port=06543']
      ],
      [
        'secret-set',
        ['production', '/apps/cms', 'X_LEVEL', 'https://x.com?u@p']
      ],
      [
        'secret-set',
        [
          'production',
          '/apps/cms',
          'X_LEVEL',
          'https://hooks.example.com/x?token=abc'
        ]
      ],
      [
        'secret-set',
        ['production', '/apps/cms', 'X_LEVEL', 'https://a.b/#k=v']
      ],
      ['nuc-install', ['x']]
    ])('refuses %s %j', (kind, args) => {
      const r = argv(kind, args);
      expect(r.rc).toBe('rc=1');
      expect(r.out).toEqual([]);
    });

    it('refuses a function folder that is a symlink', () => {
      symlinkSync(
        join(home, 'tools/cdwr/agent-queue/supabase/functions/desk-notify'),
        join(home, 'tools/cdwr/agent-queue/supabase/functions/linked')
      );
      const r = argv('supabase-function', ['linked']);
      expect(r.rc).toBe('rc=1');
      expect(r.out).toEqual([]);
    });
  });

  describe('apply_item', () => {
    const restartDry = {
      ok: true,
      plan: {
        json: {
          app: 'cdwr-cms',
          environment: 'production',
          machines: [{ id: 'm1', state: 'started', sha: 'abc' }]
        }
      }
    };
    const entry = (at = new Date().toISOString()) =>
      JSON.stringify({ apply: { sha: SHA, at } });
    const CREDS =
      'typeset +x DESK_FLY_TOKEN=fly-desk DESK_INFISICAL_CLIENT_ID=i DESK_INFISICAL_CLIENT_SECRET=s DESK_INFISICAL_PROJECT_ID=p';

    const apply = (
      it_: Record<string, unknown>,
      opts: {
        entry?: string;
        creds?: boolean;
        deployState?: string;
        env?: Record<string, string>;
      } = {}
    ) => {
      const r = run(
        ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
        {
          ENTRY: opts.entry ?? entry(),
          ITEM: JSON.stringify(it_),
          ...opts.env
        },
        [
          ...(opts.creds === false ? [] : [CREDS]),
          ...(opts.deployState
            ? [`apply_deploy_state() { print -r -- ${opts.deployState}; }`]
            : [])
        ]
      );
      return r.stdout.trim();
    };
    const nodeCalls = () => lines('node.calls');
    const restart = item('restart', ['cdwr-cms']);

    it('waits while the checkout lacks the merge', () => {
      write('git.head.rc', '1');
      write('dry.json', JSON.stringify(restartDry));
      expect(apply(restart)).toBe('wait');
      expect(nodeCalls()).toEqual([]);
    });

    it.each([
      ['null', JSON.stringify({ apply: { sha: null } })],
      ['short', JSON.stringify({ apply: { sha: 'abc1234' } })],
      ['missing', JSON.stringify({ apply: {} })]
    ])('refuses without a merge commit sha (%s)', (_n, e) => {
      expect(apply(restart, { entry: e })).toBe('refused no merge commit');
    });

    it('applies a restart after an ok dry run', () => {
      write('dry.json', JSON.stringify(restartDry));
      write('real.json', JSON.stringify({ ok: true, result: { app: 'x' } }));
      expect(apply(restart)).toMatch(/^applied \d{4}-\d\d-\d\dT\d\d:\d\dZ$/);
      expect(nodeCalls()).toEqual([
        'tools/cdwr/bin/cdwr.mjs fly restart cdwr-cms --dry-run --yes --json',
        'tools/cdwr/bin/cdwr.mjs fly restart cdwr-cms --yes --json'
      ]);
    });

    it('says already when the scale is at its target', () => {
      write(
        'dry.json',
        JSON.stringify({
          ok: true,
          plan: {
            json: {
              app: 'cdwr-cms',
              environment: 'production',
              count: 2,
              target: 2
            }
          }
        })
      );
      expect(apply(item('scale', ['cdwr-cms', '2']))).toBe('applied already 2');
      expect(nodeCalls()).toHaveLength(1);
      expect(nodeCalls()[0]).toContain('--dry-run');
    });

    it('scales when the count differs', () => {
      write(
        'dry.json',
        JSON.stringify({
          ok: true,
          plan: {
            json: {
              app: 'cdwr-cms',
              environment: 'production',
              count: 1,
              target: 2
            }
          }
        })
      );
      write('real.json', JSON.stringify({ ok: true, result: { count: 2 } }));
      expect(apply(item('scale', ['cdwr-cms', '2']))).toMatch(/^applied 20/);
      expect(nodeCalls()).toHaveLength(2);
    });

    it('refuses on the dry run verdict, no real call', () => {
      write(
        'dry.json',
        JSON.stringify({ ok: false, error: { message: 'no such app' } })
      );
      expect(apply(restart)).toBe('refused the dry run failed: no such app');
      expect(nodeCalls()).toHaveLength(1);
    });

    it('refuses when the dry run prints nothing', () => {
      write('bin/node', '#!/bin/sh\nexit 1', 0o755);
      expect(apply(restart)).toBe('refused the dry run printed nothing');
    });

    it('refuses with the message of a failing call', () => {
      write('dry.json', JSON.stringify(restartDry));
      write(
        'real.json',
        JSON.stringify({ ok: false, error: { message: 'fly · is\ndown' } })
      );
      write('node.rc', '1');
      expect(apply(restart)).toBe('refused fly - is down');
    });

    it('refuses with cdwr failed without a message', () => {
      write('dry.json', JSON.stringify(restartDry));
      write('real.json', '{"ok":false}');
      write('node.rc', '1');
      expect(apply(restart)).toBe('refused cdwr failed');
    });

    it('refuses without the desk Fly token', () => {
      write('dry.json', JSON.stringify(restartDry));
      expect(apply(restart, { creds: false })).toBe(
        'refused no DESK_FLY_TOKEN on nuc'
      );
      expect(nodeCalls()).toEqual([]);
    });

    it('restarts with the Fly token alone', () => {
      write('dry.json', JSON.stringify(restartDry));
      write('real.json', '{"ok":true}');
      const r = run(
        ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
        { ENTRY: entry(), ITEM: JSON.stringify(restart) },
        ['typeset +x DESK_FLY_TOKEN=fly-desk']
      );
      expect(r.stdout.trim()).toMatch(/^applied /);
    });

    describe('the secret kinds', () => {
      const setItem = item('secret-set', [
        'production',
        '/apps/cms',
        'DATABASE_POOL_MAX',
        '4'
      ]);
      const setDry = {
        ok: true,
        plan: {
          json: {
            environment: 'production',
            folder: '/apps/cms',
            key: 'DATABASE_POOL_MAX',
            state: 'absent',
            value: '4'
          }
        }
      };

      it.each([
        ['DESK_INFISICAL_CLIENT_ID'],
        ['DESK_INFISICAL_CLIENT_SECRET'],
        ['DESK_INFISICAL_PROJECT_ID']
      ])('refuses without %s', (name) => {
        write('dry.json', JSON.stringify(setDry));
        const creds = CREDS.split(' ')
          .filter((c) => !c.startsWith(`${name}=`))
          .join(' ');
        const r = run(
          ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
          { ENTRY: entry(), ITEM: JSON.stringify(setItem) },
          [creds]
        );
        expect(r.stdout.trim()).toBe(`refused no ${name} on nuc`);
        expect(nodeCalls()).toEqual([]);
      });

      it('names the Infisical credentials and empties the Fly and Supabase ones', () => {
        write(
          'bin/node',
          [
            '#!/bin/sh',
            `echo "$*" >> "${home}/node.calls"`,
            'case "$*" in',
            `  *--dry-run*) env > "${home}/node.dry.env"; cat "${home}/dry.json" ;;`,
            `  *) env > "${home}/node.env"; cat "${home}/real.json" ;;`,
            'esac'
          ].join('\n'),
          0o755
        );
        write('dry.json', JSON.stringify(setDry));
        write(
          'real.json',
          JSON.stringify({ ok: true, result: { outcome: 'set to 4' } })
        );
        const r = run(
          ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
          { ENTRY: entry(), ITEM: JSON.stringify(setItem) },
          [
            CREDS,
            'typeset +x DESK_SUPABASE_DB_URL=postgres://x',
            'FLY_API_TOKEN=leak'
          ]
        );
        expect(r.stdout.trim()).toMatch(
          /^applied \d{4}-\d\d-\d\dT\d\d:\d\dZ, set to 4$/
        );
        expect(nodeCalls()).toEqual([
          'tools/cdwr/bin/cdwr.mjs infisical set-config --env production --folder /apps/cms --key DATABASE_POOL_MAX --value 4 --dry-run --yes --json',
          'tools/cdwr/bin/cdwr.mjs infisical set-config --env production --folder /apps/cms --key DATABASE_POOL_MAX --value 4 --yes --json'
        ]);
        for (const name of ['node.dry.env', 'node.env']) {
          const env = file(name) ?? '';
          expect(env).toContain('INFISICAL_CLIENT_ID=i\n');
          expect(env).toContain('INFISICAL_CLIENT_SECRET=s\n');
          expect(env).toContain('INFISICAL_PROJECT_ID=p\n');
          expect(env).toContain('INFISICAL_SERVICE_TOKEN=\n');
          expect(env).toContain('FLY_API_TOKEN=\n');
          expect(env).toContain('FLY_ACCESS_TOKEN=\n');
          expect(env).toContain('AGENT_SUPABASE_DB_URL=\n');
        }
      });

      it('ticks an already-there verdict without applying', () => {
        write(
          'dry.json',
          JSON.stringify({
            ...setDry,
            plan: { json: { ...setDry.plan.json, state: 'same' } }
          })
        );
        expect(apply(setItem)).toBe('applied already set');
        expect(nodeCalls()).toHaveLength(1);
      });

      it('refuses a verdict that is not ok or already', () => {
        write(
          'dry.json',
          JSON.stringify({
            ...setDry,
            plan: { json: { ...setDry.plan.json, value: '5' } }
          })
        );
        expect(apply(setItem)).toBe('refused the dry run read another value');
      });

      it('still refuses a migration that is already applied', () => {
        write(
          'dry.json',
          JSON.stringify({
            ok: true,
            plan: {
              json: {
                environment: 'production',
                file: MIGRATION,
                applied: true,
                dryRun: null
              }
            }
          })
        );
        const r = run(
          ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
          {
            ENTRY: entry(),
            ITEM: JSON.stringify(item('supabase-migration', [MIGRATION]))
          },
          ['typeset +x DESK_SUPABASE_DB_URL=postgres://x']
        );
        expect(r.stdout.trim()).toBe('refused already applied');
      });
    });

    it('refuses a migration without a database url', () => {
      expect(apply(item('supabase-migration', [MIGRATION]))).toBe(
        'refused no DESK_SUPABASE_DB_URL on nuc'
      );
    });

    it('refuses a migration whose file changed after the merge', () => {
      write('git.diff.rc', '1');
      const r = run(
        ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
        {
          ENTRY: entry(),
          ITEM: JSON.stringify(item('supabase-migration', [MIGRATION]))
        },
        ['typeset +x DESK_SUPABASE_DB_URL=postgres://x']
      );
      expect(r.stdout.trim()).toBe('refused the file changed after the merge');
      expect(nodeCalls()).toEqual([]);
    });

    describe('supabase-function', () => {
      const fnItem = item('supabase-function', ['desk-notify']);
      const fnDry = {
        ok: true,
        plan: {
          json: {
            name: 'desk-notify',
            environment: 'production',
            exists: true,
            version: 3
          }
        }
      };
      const TOKEN = 'sbp_desk_secret';
      const withToken = [`typeset +x DESK_SUPABASE_ACCESS_TOKEN=${TOKEN}`];
      const applyFn = (
        it_: Record<string, unknown> = fnItem,
        stubs: string[] = withToken
      ) =>
        run(
          ['res="$(apply_item "$ENTRY" "$ITEM")"; print -r -- "$res"'],
          {
            ENTRY: entry(),
            ITEM: JSON.stringify(it_),
            AGENT_SUPABASE_URL: 'https://proj.supabase.co'
          },
          stubs
        ).stdout.trim();

      it('refuses without an access token', () => {
        expect(applyFn(fnItem, [])).toBe(
          'refused no DESK_SUPABASE_ACCESS_TOKEN on nuc'
        );
        expect(nodeCalls()).toEqual([]);
      });

      it('refuses a function that changed after the merge', () => {
        write('git.diff.rc', '1');
        expect(applyFn()).toBe('refused the function changed after the merge');
        expect(nodeCalls()).toEqual([]);
      });

      it('refuses a checkout with local changes to the function', () => {
        write(
          'git.status',
          '?? tools/cdwr/agent-queue/supabase/functions/_shared/extra.ts\n'
        );
        expect(applyFn()).toBe(
          'refused the checkout has local changes to the function'
        );
        expect(nodeCalls()).toEqual([]);
      });

      it('applies after a dry run that read the same function, with the token in the env only', () => {
        write(
          'bin/node',
          [
            '#!/bin/sh',
            `echo "$*" >> "${home}/node.calls"`,
            'case "$*" in',
            `  *--dry-run*) env > "${home}/node.dry.env"; cat "${home}/dry.json" ;;`,
            `  *) env > "${home}/node.env"; cat "${home}/real.json" ;;`,
            'esac'
          ].join('\n'),
          0o755
        );
        write('dry.json', JSON.stringify(fnDry));
        write('real.json', JSON.stringify({ ok: true, result: {} }));
        expect(applyFn()).toMatch(/^applied \d{4}-\d\d-\d\dT\d\d:\d\dZ$/);
        expect(nodeCalls()).toEqual([
          'tools/cdwr/bin/cdwr.mjs agent supabase-function desk-notify --dry-run --yes --json',
          'tools/cdwr/bin/cdwr.mjs agent supabase-function desk-notify --yes --json'
        ]);
        expect(nodeCalls().join('\n')).not.toContain(TOKEN);
        for (const name of ['node.dry.env', 'node.env']) {
          const env = file(name) ?? '';
          expect(env).toContain(`SUPABASE_ACCESS_TOKEN=${TOKEN}\n`);
          expect(env).toContain(
            'AGENT_SUPABASE_URL=https://proj.supabase.co\n'
          );
          expect(env).toContain('AGENT_SUPABASE_DB_URL=\n');
          expect(env).toContain('FLY_API_TOKEN=\n');
          expect(env).toContain('INFISICAL_SERVICE_TOKEN=\n');
        }
      });

      it('refuses a dry run that read another function', () => {
        write(
          'dry.json',
          JSON.stringify({
            ...fnDry,
            plan: { json: { ...fnDry.plan.json, name: 'other' } }
          })
        );
        expect(applyFn()).toBe(
          'refused the dry run read other, not desk-notify'
        );
        expect(nodeCalls()).toHaveLength(1);
      });

      it('refuses a dry run that did not read production', () => {
        write(
          'dry.json',
          JSON.stringify({
            ...fnDry,
            plan: { json: { ...fnDry.plan.json, environment: 'preview' } }
          })
        );
        expect(applyFn()).toMatch(/^refused /);
        expect(nodeCalls()).toHaveLength(1);
      });
    });

    describe('agent-deploy', () => {
      const deploy = item('agent-deploy', []);

      it('refuses without deploy.json', () => {
        expect(apply(deploy)).toBe('refused no self-deploy on this host');
      });

      it('applies once the tag contains the merge', () => {
        write('deploy.json', JSON.stringify({ phase: 'ok', tag: TAG }));
        expect(apply(deploy)).toBe(`applied deployed ${TAG}`);
      });

      it('waits while the tag lacks the merge', () => {
        write('deploy.json', JSON.stringify({ phase: 'ok', tag: TAG }));
        write('git.tag.rc', '1');
        expect(apply(deploy)).toBe('wait');
      });

      it('waits for a tag that is not a sha', () => {
        write('deploy.json', JSON.stringify({ phase: 'ok', tag: 'latest' }));
        expect(apply(deploy)).toBe('wait');
      });

      it('refuses a failed roll-out', () => {
        write('deploy.json', JSON.stringify({ phase: 'stuck', tag: TAG }));
        expect(apply(deploy)).toBe(`refused self-deploy of ${TAG}: stuck`);
      });

      it('refuses after the wait limit', () => {
        write('deploy.json', JSON.stringify({ phase: 'ok', tag: TAG }));
        write('git.tag.rc', '1');
        const old = new Date(Date.now() - 4 * 3600_000).toISOString();
        expect(apply(deploy, { entry: entry(old) })).toBe(
          'refused no self-deploy within 3 hours'
        );
      });
    });

    describe('nuc-install', () => {
      const install = item('nuc-install', []);
      const nuc = (phase: string, main = 'f'.repeat(40)) =>
        write(
          'nuc-apply.json',
          JSON.stringify({ sha: 'e'.repeat(40), main, phase, changed: [] })
        );

      it('refuses without nuc-apply.json', () => {
        expect(apply(install)).toBe('refused no nuc-apply on this host');
      });

      it('applies once a clean run read a main with the merge', () => {
        nuc('ok');
        expect(apply(install)).toBe('applied installed eeeeeee');
      });

      it('waits while its main lacks the merge', () => {
        nuc('ok');
        write('git.tag.rc', '1');
        expect(apply(install)).toBe('wait');
      });

      it('waits for a main that is not a sha', () => {
        nuc('ok', 'main');
        expect(apply(install)).toBe('wait');
      });

      it('refuses a failed run', () => {
        nuc('failed');
        expect(apply(install)).toBe('refused nuc-apply of eeeeeee: failed');
      });

      it('refuses after the wait limit', () => {
        nuc('ok');
        write('git.tag.rc', '1');
        const old = new Date(Date.now() - 4 * 3600_000).toISOString();
        expect(apply(install, { entry: entry(old) })).toBe(
          'refused no nuc-apply within 3 hours'
        );
      });
    });

    describe('after-deploy', () => {
      const scale = item('scale', ['cdwr-cms', '2'], { afterDeploy: true });

      it('waits on wait', () => {
        expect(apply(scale, { deployState: 'wait' })).toBe('wait');
        expect(nodeCalls()).toEqual([]);
      });

      it('refuses on failed', () => {
        expect(apply(scale, { deployState: 'failed' })).toBe(
          'refused production deploy failed'
        );
      });

      it('refuses a deploy that never came', () => {
        const old = new Date(Date.now() - 4 * 3600_000).toISOString();
        expect(apply(scale, { deployState: 'wait', entry: entry(old) })).toBe(
          'refused no production deploy within 3 hours'
        );
      });

      it('goes on once the deploy is ok', () => {
        write(
          'dry.json',
          JSON.stringify({
            ok: true,
            plan: {
              json: {
                app: 'cdwr-cms',
                environment: 'production',
                count: 2,
                target: 2
              }
            }
          })
        );
        expect(apply(scale, { deployState: 'ok' })).toBe('applied already 2');
      });
    });
  });

  describe('apply_list', () => {
    // apply_item answers per spec from RES, apply_tick records its arguments
    const list = (
      items: Record<string, unknown>[],
      res: Record<string, string>,
      opts: {
        tickRc?: number;
        saveRc?: number;
        apply?: object;
        // The PR's files as `status<TAB>filename` lines
        files?: string[];
      } = {}
    ) => {
      const entry = {
        pr: 5,
        apply: {
          commentId: 'c1',
          sha: SHA,
          items,
          left: [],
          invalid: null,
          done: false,
          ...opts.apply
        }
      };
      const r = run(
        ['apply_list COD-9 "$ENTRY"'],
        {
          ENTRY: JSON.stringify(entry),
          RES: JSON.stringify(res),
          FILES: (opts.files ?? []).join('\n')
        },
        [
          'apply_item() { print -r -- "$(jq -r .spec <<<"$2")" >> "' +
            home +
            '/item.calls"; jq -r --arg s "$(jq -r .spec <<<"$2")" \'.[$s] // ""\' <<<"$RES"; }',
          `apply_tick() { print -r -- "$*" >> "${home}/tick.calls"; return ${opts.tickRc ?? 0}; }`,
          `apply_save() { print -r -- "$1" >> "${home}/save.calls"; return ${opts.saveRc ?? 0}; }`,
          // The checkout has the merge, and the PR's files read as FILES (none by default)
          'git() { return 0; }',
          'gh_identity() { return 0; }',
          'gh() { [[ -z "$FILES" ]] || print -r -- "$FILES"; }',
          'note() { :; }',
          'record() { :; }',
          `own_event() { print -r -- "$1" >> "${home}/own.calls"; }`,
          `notice() { print -r -- "$1|$3" >> "${home}/notices"; }`
        ]
      );
      return {
        own: lines('own.calls').map(
          (l) => JSON.parse(l) as Record<string, unknown>
        ),
        out: JSON.parse(r.stdout.trim().split('\n').pop() ?? '{}') as {
          apply: {
            done: boolean;
            told?: boolean;
            invalid: string | null;
            stoppedAt?: string;
            items: { status: string; outcome?: string; ticked?: boolean }[];
          };
        },
        ticks: lines('tick.calls'),
        items: lines('item.calls'),
        saves: lines('save.calls'),
        notices: lines('notices')
      };
    };
    const a = item('restart', ['cdwr-cms']);
    const b = item('restart', ['cdwr-headless-moon']);

    it('replays the four items of a database split without a value in comment, notice or notes', () => {
      const SECRET = 'postgres://postgres:S3cret@db.x/postgres';
      const F = '/apps/cms';
      const items = [
        item('secret-copy', [
          'production',
          F,
          'DATABASE_URL',
          'DIRECT_DATABASE_URL'
        ]),
        item('secret-rewrite', [
          'production',
          F,
          'DATABASE_URL',
          'host=aws-0-eu-central-1.pooler.supabase.com',
          'port=6543',
          'user=postgres.abcdefgh'
        ]),
        item('secret-set', ['production', F, 'DATABASE_POOL_MAX', '4']),
        item('restart', ['cdwr-cms'])
      ];
      const dry = (json: unknown) =>
        JSON.stringify({ ok: true, plan: { json } });
      const at = { environment: 'production', folder: F, debug: SECRET };
      const answers: Record<string, string> = {
        'copy-secret': dry({
          ...at,
          from: 'DATABASE_URL',
          to: 'DIRECT_DATABASE_URL',
          state: 'absent'
        }),
        'rewrite-url': dry({
          ...at,
          key: 'DATABASE_URL',
          state: 'different',
          shape: {
            host: {
              from: 'db.x',
              to: 'aws-0-eu-central-1.pooler.supabase.com'
            },
            port: { from: '5432', to: '6543' },
            userChanged: true,
            passwordKept: true
          }
        }),
        'set-config': dry({
          ...at,
          key: 'DATABASE_POOL_MAX',
          state: 'absent',
          value: '4'
        }),
        restart: dry({
          environment: 'production',
          app: 'cdwr-cms',
          machines: [{ id: 'm1' }]
        })
      };
      for (const [k, v] of Object.entries(answers)) write(`dry.${k}.json`, v);
      const real = (outcome?: string) =>
        JSON.stringify({
          ok: true,
          result: { ...(outcome ? { outcome } : {}), value: SECRET }
        });
      write(
        'real.copy-secret.json',
        real('copied DATABASE_URL to DIRECT_DATABASE_URL')
      );
      write(
        'real.rewrite-url.json',
        real('rewrote DATABASE_URL: host, port, user')
      );
      write('real.set-config.json', real('set DATABASE_POOL_MAX'));
      write('real.restart.json', JSON.stringify({ ok: true }));
      write(
        'bin/node',
        [
          '#!/bin/sh',
          `echo "$*" >> "${home}/node.calls"`,
          'for k in copy-secret rewrite-url set-config restart; do',
          '  case "$*" in *" $k "*) key=$k ;; esac',
          'done',
          'case "$*" in',
          `  *--dry-run*) cat "${home}/dry.$key.json" ;;`,
          `  *) cat "${home}/real.$key.json" ;;`,
          'esac'
        ].join('\n'),
        0o755
      );
      const entry = {
        pr: 5,
        apply: {
          commentId: 'c1',
          sha: SHA,
          items,
          left: [],
          invalid: null,
          done: false
        }
      };
      const r = run(
        ['apply_list COD-830 "$ENTRY"'],
        { ENTRY: JSON.stringify(entry) },
        [
          'typeset +x DESK_FLY_TOKEN=fly-desk DESK_INFISICAL_CLIENT_ID=i DESK_INFISICAL_CLIENT_SECRET=s DESK_INFISICAL_PROJECT_ID=p',
          `apply_tick() { print -r -- "$*" >> "${home}/tick.calls"; return 0; }`,
          `apply_save() { return 0; }`,
          'git() { return 0; }',
          'gh_identity() { return 0; }',
          'gh() { return 0; }',
          `note() { print -r -- "$*" >> "${home}/notes"; }`,
          'record() { :; }',
          `notice() { print -r -- "$1|$3" >> "${home}/notices"; }`
        ]
      );
      const out = JSON.parse(r.stdout.trim().split('\n').pop() ?? '{}') as {
        apply: {
          done: boolean;
          items: { status: string; outcome: string }[];
        };
      };
      expect(out.apply.items.map((i) => i.status)).toEqual([
        'applied',
        'applied',
        'applied',
        'applied'
      ]);
      expect(out.apply.items[0]?.outcome).toMatch(
        /, copied DATABASE_URL to DIRECT_DATABASE_URL$/
      );
      expect(out.apply.items[2]?.outcome).toMatch(/, set DATABASE_POOL_MAX$/);
      const ticks = lines('tick.calls');
      expect(ticks).toHaveLength(4);
      expect(ticks[1]).toContain('rewrote DATABASE_URL: host, port, user');
      const notices = lines('notices');
      expect(notices).toHaveLength(1);
      expect(notices[0]).toContain(
        'secret-copy production /apps/cms DATABASE_URL'
      );
      const everything = [
        JSON.stringify(out),
        ...ticks,
        ...notices,
        ...lines('notes'),
        r.stdout,
        r.stderr
      ].join('\n');
      expect(everything).not.toContain('S3cret');
      expect(everything).not.toContain('postgres://postgres:');
    });

    it('marks a list with an invalid item and applies nothing', () => {
      const bad = item('restart', ['cdwr-cms;rm']);
      const r = list([a, bad], {
        [a.spec]: 'applied x',
        [bad.spec]: 'applied x'
      });
      expect(r.out.apply.invalid).toBe(
        'restart cdwr-cms;rm: not in the vocabulary'
      );
      expect(r.out.apply.done).toBe(true);
      expect(r.out.apply.stoppedAt).toMatch(ISO);
      expect(r.out.apply.items.map((i) => i.status)).toEqual([
        'pending',
        'pending'
      ]);
      expect(r.ticks).toEqual([]);
      expect(r.notices).toHaveLength(1);
      expect(r.notices[0]).toMatch(/^action\|COD-9: apply list not applied: /);
    });

    it('marks a migration the PR did not add as invalid', () => {
      const m = item('supabase-migration', [MIGRATION]);
      const r = list([m], { [m.spec]: 'applied x' });
      expect(r.out.apply.invalid).toBe(`${m.spec}: PR 5 did not add it`);
      expect(r.out.apply.done).toBe(true);
      expect(r.ticks).toEqual([]);
    });

    it('still marks a migration the PR only modified as invalid', () => {
      const m = item('supabase-migration', [MIGRATION]);
      const r = list(
        [m],
        { [m.spec]: 'applied x' },
        {
          files: [`modified\t${MIGRATION}`]
        }
      );
      expect(r.out.apply.invalid).toBe(`${m.spec}: PR 5 did not add it`);
    });

    describe('a function the PR must have touched', () => {
      const FN = 'tools/cdwr/agent-queue/supabase/functions';
      const f = item('supabase-function', ['desk-notify']);
      const check = (files: string[]) =>
        list([f], { [f.spec]: 'applied x' }, { files });

      it('marks a function whose PR touched only another function as invalid', () => {
        const r = check([`modified\t${FN}/other/index.ts`]);
        expect(r.out.apply.invalid).toBe(`${f.spec}: PR 5 did not touch it`);
        expect(r.out.apply.done).toBe(true);
        expect(r.items).toEqual([]);
      });

      it('marks a function as invalid when the PR files read as none', () => {
        const r = check([]);
        expect(r.out.apply.invalid).toBe(`${f.spec}: PR 5 did not touch it`);
      });

      it('passes a PR that touched the function folder', () => {
        const r = check([`modified\t${FN}/desk-notify/index.ts`]);
        expect(r.out.apply.invalid).toBeNull();
        expect(r.items).toEqual([f.spec]);
      });

      it('does not count a path that only contains the function folder', () => {
        const r = check([
          `modified\ttools/cdwr/src/__fixtures__/${FN}/_shared/x.ts`
        ]);
        expect(r.out.apply.invalid).toBe(`${f.spec}: PR 5 did not touch it`);
      });

      it('passes a PR that moved a file out of _shared', () => {
        const r = check([
          `renamed\ttools/cdwr/agent-queue/lib/x.ts`,
          `moved\t${FN}/_shared/x.ts`
        ]);
        expect(r.out.apply.invalid).toBeNull();
      });

      it('passes a PR that touched only _shared', () => {
        const r = check([`modified\t${FN}/_shared/x.ts`]);
        expect(r.out.apply.invalid).toBeNull();
        expect(r.items).toEqual([f.spec]);
      });
    });

    it('stops at the first refusal', () => {
      const r = list([a, b], {
        [a.spec]: 'refused nope',
        [b.spec]: 'applied x'
      });
      expect(r.out.apply.items).toEqual([
        expect.objectContaining({
          status: 'refused',
          outcome: 'refused: nope'
        }),
        expect.objectContaining({ status: 'pending' })
      ]);
      expect(r.out.apply.done).toBe(true);
      // The stopped loop's age on the desk
      expect(r.out.apply.stoppedAt).toMatch(ISO);
      expect(r.ticks).toEqual(['c1 restart cdwr-cms refused: nope false']);
      expect(r.notices).toHaveLength(1);
      expect(r.notices[0]).toMatch(
        /^action\|COD-9: apply list stopped at restart cdwr-cms: nope/
      );
    });

    describe('own events', () => {
      it('records an invalid list as one refused event', () => {
        const bad = item('restart', ['cdwr-cms;rm']);
        const r = list([a, bad], { [a.spec]: 'applied x' });
        expect(r.own).toEqual([
          {
            event_id: 'apply:COD-9:c1:invalid',
            kind: 'apply',
            ticket: 'COD-9',
            pr: 5,
            target: 'the apply list',
            result: 'refused',
            reason: 'restart cdwr-cms;rm: not in the vocabulary'
          }
        ]);
      });

      it('records an applied and a refused item', () => {
        const r = list([a, b], {
          [a.spec]: 'applied 2026-11-20T07:12Z',
          [b.spec]: 'refused nope'
        });
        expect(r.own).toEqual([
          {
            event_id: 'apply:COD-9:c1:0',
            kind: 'apply',
            ticket: 'COD-9',
            pr: 5,
            target: a.spec,
            result: 'applied',
            reason: null
          },
          {
            event_id: 'apply:COD-9:c1:1',
            kind: 'apply',
            ticket: 'COD-9',
            pr: 5,
            target: b.spec,
            result: 'refused',
            reason: 'nope'
          }
        ]);
      });

      it('records nothing for a waiting item', () => {
        expect(list([a], { [a.spec]: 'wait' }).own).toEqual([]);
      });
    });

    it('is done with a summary when all applied', () => {
      const r = list([a, b], {
        [a.spec]: 'applied 2026-11-20T07:12Z',
        [b.spec]: 'applied already 2'
      });
      expect(r.out.apply.items.map((i) => i.status)).toEqual([
        'applied',
        'applied'
      ]);
      expect(r.out.apply.done).toBe(true);
      expect(r.out.apply.stoppedAt).toBeUndefined();
      expect(r.ticks).toEqual([
        'c1 restart cdwr-cms 2026-11-20T07:12Z true',
        'c1 restart cdwr-headless-moon already 2 true'
      ]);
      expect(r.notices).toEqual([
        'info|COD-9 merged: applied restart cdwr-cms, restart cdwr-headless-moon (already 2); nothing left for you'
      ]);
    });

    it('leaves a waiting entry pending without a notice', () => {
      const r = list([a, b], { [a.spec]: 'wait', [b.spec]: 'applied x' });
      expect(r.out.apply.items.map((i) => i.status)).toEqual([
        'pending',
        'pending'
      ]);
      expect(r.out.apply.done).toBe(false);
      expect(r.ticks).toEqual([]);
      expect(r.notices).toEqual([]);
    });

    it('runs nothing more when watch.json is not saved', () => {
      const r = list(
        [a, b],
        { [a.spec]: 'applied x', [b.spec]: 'applied y' },
        { saveRc: 1 }
      );
      expect(r.items).toEqual([a.spec]);
      expect(r.ticks).toEqual([]);
      expect(r.out.apply.items.map((i) => i.status)).toEqual([
        'applied',
        'pending'
      ]);
      expect(r.notices).toEqual([]);
    });

    it('keeps a tick Linear did not take for the next run, and tells once', () => {
      const first = list([a], { [a.spec]: 'applied x' }, { tickRc: 1 });
      expect(first.out.apply.items[0]).toMatchObject({
        status: 'applied',
        ticked: false
      });
      expect(first.out.apply.told).toBe(true);
      expect(first.notices).toHaveLength(1);

      for (const name of ['tick.calls', 'item.calls', 'notices']) {
        rmSync(join(home, name));
      }
      const again = list(first.out.apply.items, {}, { apply: first.out.apply });
      expect(again.items).toEqual([]);
      expect(again.ticks).toEqual(['c1 restart cdwr-cms x true']);
      expect(again.out.apply.items[0]?.ticked).toBe(true);
      expect(again.notices).toEqual([]);
    });

    it('keeps what applied before a wait', () => {
      const r = list([a, b], { [a.spec]: 'applied x', [b.spec]: 'wait' });
      expect(r.out.apply.items.map((i) => i.status)).toEqual([
        'applied',
        'pending'
      ]);
      expect(r.out.apply.done).toBe(false);
      expect(r.ticks).toHaveLength(1);
      expect(r.notices).toEqual([]);
    });
  });

  // The desk's Retry apply: a stopped list starts again from its refused item
  describe('apply_retry_pass', () => {
    const OPEN =
      'Apply list:\n- [x] restart cdwr-cms · applied x\n- [ ] restart cdwr-headless-moon · refused: nope\n- [ ] scale cdwr-cms 2';
    const stopped = (apply: Record<string, unknown> = {}) => ({
      pr: 5,
      apply: {
        commentId: 'c1',
        sha: SHA,
        items: [
          item('restart', ['cdwr-cms'], {
            status: 'applied',
            outcome: 'applied x',
            ticked: true
          }),
          item('restart', ['cdwr-headless-moon'], {
            status: 'refused',
            outcome: 'refused: nope',
            ticked: true
          }),
          item('scale', ['cdwr-cms', '2'])
        ],
        left: [],
        invalid: null,
        done: true,
        told: true,
        stoppedAt: '2026-12-30T10:00:00Z',
        ...apply
      }
    });
    const retry = (
      opts: {
        apply?: Record<string, unknown>;
        entry?: object | null;
        comment?: string | null;
        ack?: string;
        ticket?: string;
        at?: string;
        paused?: boolean;
        telemetry?: boolean;
      } = {}
    ) => {
      write(
        'watch.json',
        JSON.stringify({ 'COD-9': opts.entry ?? stopped(opts.apply) })
      );
      write(
        'rows.json',
        JSON.stringify([
          {
            id: 7,
            at: opts.at ?? new Date().toISOString(),
            kind: 'apply-retry',
            args: { ticket: opts.ticket ?? 'COD-9' },
            actor: 'håkan'
          }
        ])
      );
      write('ack.json', opts.ack ?? '[{"id":7}]');
      write(
        'comment.json',
        JSON.stringify({
          data: { comment: { body: opts.comment ?? OPEN } }
        })
      );
      if (opts.comment === null) write('comment.fail', '');
      if (opts.paused) write('paused', '');
      const r = run(['apply_lists'], {}, [
        'DESK_STALE_SECS=900; COMMENT_READ=comment-read',
        `telemetry_on() { return ${opts.telemetry === false ? 1 : 0}; }`,
        `supabase_select() { cat "${home}/rows.json"; }`,
        `supabase_patch() { print -r -- "$1 $2 $3" >> "${home}/patch.calls"; cat "${home}/ack.json"; }`,
        `supabase_upsert() { print -r -- "$3" >> "${home}/upsert.calls"; }`,
        `linear() { [[ -e "${home}/comment.fail" ]] && return 1; cat "${home}/comment.json"; }`,
        `apply_list() { print -r -- "$1" >> "${home}/list.calls"; print -r -- "$2"; }`,
        'note() { :; }'
      ]);
      expect(r.status).toBe(0);
      const saved = JSON.parse(file('watch.json') ?? '{}') as Record<
        string,
        {
          apply: {
            done: boolean;
            told: boolean;
            stoppedAt?: string;
            retries?: number;
            items: { status: string; outcome: string | null }[];
          };
        }
      >;
      return {
        patches: lines('patch.calls').map((l) =>
          JSON.parse(l.slice(l.indexOf('{')))
        ),
        acks: lines('patch.calls'),
        activity: lines('upsert.calls').map(
          (l) => JSON.parse(l) as Record<string, unknown>
        ),
        listed: lines('list.calls'),
        apply: saved['COD-9']?.apply
      };
    };

    it('retries a stopped list from its refused item', () => {
      const r = retry();
      expect(r.acks[0]).toContain('id=eq.7&status=eq.pending');
      expect(r.patches[0]).toMatchObject({
        status: 'applied',
        note: 'retrying from restart cdwr-headless-moon'
      });
      expect(r.apply?.items.map((i) => i.status)).toEqual([
        'applied',
        'pending',
        'pending'
      ]);
      expect(r.apply?.items[1]?.outcome).toBeNull();
      expect(r.apply).toMatchObject({ done: false, told: false, retries: 1 });
      expect(r.apply?.stoppedAt).toBeUndefined();
      // apply_lists picks the entry up in the same run
      expect(r.listed).toEqual(['COD-9']);
      expect(r.activity).toEqual([
        expect.objectContaining({
          event_id: 'desk:7',
          ticket: 'COD-9',
          actor: 'human',
          change:
            'apply list of COD-9 retried from restart cdwr-headless-moon from the desk (håkan)'
        })
      ]);
    });

    it.each([
      [
        'an invalid list',
        { apply: { invalid: 'x: not in the vocabulary' } },
        'the list is invalid: drop the item instead'
      ],
      [
        'a retry running',
        {
          apply: {
            done: false,
            items: [item('restart', ['cdwr-cms'], { status: 'pending' })]
          }
        },
        'a retry is running'
      ],
      [
        'nothing refused',
        {
          apply: {
            items: [
              item('restart', ['cdwr-cms'], { status: 'applied', ticked: true })
            ]
          }
        },
        'nothing stopped'
      ],
      [
        'three retries',
        { apply: { retries: 3 } },
        'retried 3 times; drop it or do it by hand'
      ],
      [
        'a dropped item',
        {
          comment: OPEN.replace(
            'restart cdwr-headless-moon · refused: nope',
            '~~restart cdwr-headless-moon~~'
          )
        },
        'restart cdwr-headless-moon was dropped or ticked'
      ],
      [
        'a ticked item',
        {
          comment: OPEN.replace(
            '[ ] restart cdwr-headless-moon',
            '[x] restart cdwr-headless-moon'
          )
        },
        'restart cdwr-headless-moon was dropped or ticked'
      ],
      [
        'a spec listed twice',
        {
          comment: OPEN.replace(
            '- [ ] restart cdwr-headless-moon · refused: nope',
            '- [ ] ~~restart cdwr-headless-moon~~\n- [ ] restart cdwr-headless-moon'
          )
        },
        'restart cdwr-headless-moon is listed twice: drop it or do it by hand'
      ],
      [
        'an expired command',
        { at: new Date(Date.now() - 3600_000).toISOString() },
        'expired'
      ],
      ['a bad ticket', { ticket: 'nope' }, 'bad ticket']
    ])('refuses %s', (_name, opts, why) => {
      const before = JSON.stringify(
        (opts as { apply?: Record<string, unknown> }).apply
          ? stopped((opts as { apply: Record<string, unknown> }).apply)
          : stopped()
      );
      const r = retry(opts as Parameters<typeof retry>[0]);
      expect(r.patches[0]).toMatchObject({ status: 'refused', note: why });
      expect(JSON.stringify({ pr: 5, apply: r.apply })).toBe(before);
      expect(r.activity[0]?.['change']).toBe(
        `apply-retry refused from the desk (håkan): ${why}`
      );
    });

    it('refuses a ticket with no apply list', () => {
      const r = retry({ entry: { pr: 5 } });
      expect(r.patches[0]).toMatchObject({
        status: 'refused',
        note: 'COD-9 has no apply list'
      });
    });

    it('leaves the command pending when the comment can not be read', () => {
      const r = retry({ comment: null });
      expect(r.acks).toEqual([]);
      expect(r.activity).toEqual([]);
      expect(r.apply).toMatchObject({ done: true, told: true });
      expect(r.apply?.items[1]?.status).toBe('refused');
    });

    it('changes nothing when the ack did not land', () => {
      const r = retry({ ack: '[]' });
      expect(r.acks).toHaveLength(1);
      expect(r.activity).toEqual([]);
      expect(r.apply).toMatchObject({ done: true, told: true });
      expect(r.apply?.items[1]?.status).toBe('refused');
      expect(r.apply).not.toHaveProperty('retries');
    });

    it('does nothing while paused or without telemetry', () => {
      for (const opts of [{ paused: true }, { telemetry: false }]) {
        const r = retry(opts);
        expect(r.acks).toEqual([]);
        expect(r.apply?.items[1]?.status).toBe('refused');
        rmSync(join(home, 'paused'), { force: true });
      }
    });
  });
});

// The docs import (COD-1123): cdwr's own docs follow main once production's cms has every migration
describe('apply.sh docs import', () => {
  const fn = (name: string) =>
    `${APPLY}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq', 'git');
  const CONSTANTS = APPLY.match(/^DOCS_SYNC_\w+=.*$/gm) ?? [];
  const FNS = [
    'docs_sync_files',
    'docs_sync_live',
    'docs_sync_due',
    'docs_sync_kill',
    'docs_sync_cdwr',
    'docs_sync_outcome',
    'docs_sync'
  ].map(fn);
  const A = 'a'.repeat(40);
  const B = 'b'.repeat(40);
  const MANIFEST = JSON.stringify({
    sections: [
      { title: 'T', path: 't', intro: 'README.md', docs: [{ file: 'a.md' }] }
    ]
  });
  const BASE: Record<string, string> = {
    'docs.manifest.json': MANIFEST,
    'README.md': 'intro',
    'a.md': 'one',
    'other.txt': 'one'
  };
  let home: string;
  let repo: string;

  const write = (dir: string, name: string, content: string, mode?: number) => {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), content);
    if (mode) chmodSync(join(dir, name), mode);
  };
  const file = (name: string) =>
    existsSync(join(home, name))
      ? readFileSync(join(home, name), 'utf8').trim()
      : null;
  const lines = (name: string) =>
    (file(name) ?? '').split('\n').filter(Boolean);
  const state = () => JSON.parse(file('docs-sync.json') ?? 'null');

  const git = (...args: string[]) =>
    spawnSync(
      'git',
      [
        '-C',
        repo,
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t',
        '-c',
        'commit.gpgsign=false',
        ...args
      ],
      { encoding: 'utf8' }
    );
  // A real repo: the base commit, then one commit per change set. Returns every commit's sha.
  const mkRepo = (changes: Record<string, string>[] = []) => {
    git('init', '-q', '-b', 'main');
    const shas: string[] = [];
    for (const set of [BASE, ...changes]) {
      for (const [name, content] of Object.entries(set))
        write(repo, name, content);
      git('add', '-A');
      git('commit', '-q', '-m', `c${shas.length}`);
      shas.push(git('rev-parse', 'HEAD').stdout.trim());
    }
    return shas;
  };

  // tenant_state rows with cdwr-cms's machines
  const rows = (machines: unknown) =>
    JSON.stringify([{ apps: [{ app: 'cdwr-cms', machines }] }]);
  const started = (sha: string) => ({ state: 'started', sha });
  const stopped = (sha: string) => ({ state: 'stopped', sha });

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'docs-sync-'));
    repo = mkdtempSync(join(tmpdir(), 'docs-sync-repo-'));
    // Only node is faked; git is the real one
    write(
      home,
      'bin/node',
      [
        '#!/bin/sh',
        `echo "$*" >> "${home}/node.calls"`,
        `if [ -e "${home}/node.hang" ]; then sleep 30 & echo $! > "${home}/child.pid"; wait; fi`,
        'case "$*" in',
        `  *--dry-run*) cat "${home}/dry.json" ;;`,
        `  *) cat "${home}/real.json" ;;`,
        'esac'
      ].join('\n'),
      0o755
    );
    write(home, 'dry.json', '{}');
    write(home, 'real.json', '{}');
    write(home, 'tenant_state.json', '[]');
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  });

  const run = (body: string[]) =>
    spawnSync(
      'zsh',
      [
        '-c',
        [
          `HOME_DIR="${home}"; REPO="${repo}"; check=false`,
          'DESK_FLY_TOKEN=fly; DESK_INFISICAL_CLIENT_ID=id; DESK_INFISICAL_CLIENT_SECRET=secret; DESK_INFISICAL_PROJECT_ID=project',
          'AGENT_QUEUE_DOCS_DEADLINE=20',
          ...CONSTANTS,
          'note() { print -r -- "$*" >> "$HOME_DIR/note.log"; }',
          'record() { print -r -- "$*" >> "$HOME_DIR/record.log"; }',
          'own_event() { print -r -- "$*" >> "$HOME_DIR/own_event.log"; }',
          'notice() { print -r -- "$*" >> "$HOME_DIR/notice.log"; }',
          'telemetry_on() { return 0; }',
          'desk_platform_on() { return 0; }',
          'supabase_select_checked() { [[ -e "$HOME_DIR/rows.fail" ]] && return 1; cat "$HOME_DIR/tenant_state.json"; }',
          ...FNS,
          ...body
        ].join('\n')
      ],
      {
        encoding: 'utf8',
        env: {
          PATH: `${join(home, 'bin')}:${process.env['PATH'] ?? ''}`,
          HOME: home,
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_NOSYSTEM: '1'
        }
      }
    );

  describe('docs_sync_live', () => {
    const live = (tenantState: string, fail = false) => {
      write(home, 'tenant_state.json', tenantState);
      if (fail) write(home, 'rows.fail', '');
      return run(['docs_sync_live']).stdout.trim();
    };

    it.each([
      ['the started machines', rows([started(A), stopped(B)]), A],
      ['all machines when none started', rows([stopped(A), stopped(A)]), A],
      ['two different shas', rows([started(A), started(B)]), ''],
      [
        'a started machine without a sha',
        rows([started(A), { state: 'started' }]),
        ''
      ],
      [
        'a started machine with an invalid sha',
        rows([started(A), started('main')]),
        ''
      ],
      ['null machines', rows(null), ''],
      [
        'only cdwr-cms without a preview key',
        JSON.stringify([
          {
            apps: [
              { app: 'cdwr-cms-acme', machines: [started(B)] },
              { app: 'cdwr-cms', preview: 'pr-1', machines: [started(B)] },
              { app: 'cdwr-cms', machines: [started(A)] }
            ]
          }
        ]),
        A
      ]
    ])('picks %s', (_name, tenantState, expected) => {
      expect(live(tenantState)).toBe(expected);
    });

    it('prints nothing when the read fails', () => {
      expect(live(rows([started(A)]), true)).toBe('');
    });
  });

  describe('docs_sync_due', () => {
    const due = (live: string, last = '') =>
      run([`docs_sync_due "${live}" "${last}"`]).stdout.trim();

    it('waits when live is empty', () => {
      mkRepo();
      expect(due('')).toMatch(/^wait /);
    });

    it('waits when live is not in the checkout', () => {
      mkRepo();
      expect(due('1'.repeat(40))).toMatch(/^wait 1111111.*not in the checkout/);
    });

    it('is due with no last import', () => {
      const [c0, c1] = mkRepo([{ 'a.md': 'two' }]);
      expect(due(c0, '')).toBe(`due ${c1}`);
    });

    it('is the same when last is HEAD', () => {
      const [c0, c1] = mkRepo([{ 'a.md': 'two' }]);
      expect(due(c0, c1)).toBe(`same ${c1}`);
    });

    it('is the same when only an unrelated file changed', () => {
      const [c0, c1] = mkRepo([{ 'other.txt': 'two' }]);
      expect(due(c0, c0)).toBe(`same ${c1}`);
    });

    it('is due when a file the manifest names changed', () => {
      const [c0, c1] = mkRepo([{ 'a.md': 'two' }]);
      expect(due(c0, c0)).toBe(`due ${c1}`);
    });

    it.each([
      'libs/shared/util/docs/src/x.ts',
      'libs/app-cms/feature/docs-import/src/x.ts',
      'tools/cdwr/src/commands/docs/sync.ts'
    ])('is due when the import code changed (%s)', (file) => {
      const [c0, c1] = mkRepo([{ [file]: 'x' }]);
      expect(due(c0, c0)).toBe(`due ${c1}`);
    });

    it('waits when a migration differs between live and HEAD', () => {
      const [c0] = mkRepo([{ 'apps/cms/src/migrations/x.ts': 'x' }]);
      expect(due(c0, '')).toMatch(/^wait .*migration/);
    });
  });

  describe('docs_sync_outcome', () => {
    it.each([
      ['nothing', '{"ok":true,"nothing":"x"}', 'nothing'],
      ['planned', '{"ok":true,"dryRun":true}', 'planned'],
      ['done', '{"ok":true,"result":{}}', 'done'],
      ['failed', '{"ok":false,"error":{"message":"a\\nb"}}', 'failed a b'],
      ['empty', '', 'failed cdwr printed nothing'],
      [
        'partly written',
        '{"ok":false,"result":{"summary":"2 of 5 pages written"}}',
        'failed partly written: 2 of 5 pages written'
      ],
      [
        'a github token',
        `{"ok":false,"error":{"message":"bad ghp_${'a'.repeat(30)} here"}}`,
        'failed bad (withheld) here'
      ],
      [
        'a database url',
        '{"ok":false,"error":{"message":"cannot reach postgres://user:pw@host/db now"}}',
        'failed cannot reach (withheld) now'
      ],
      [
        'a fly token',
        '{"ok":false,"error":{"message":"auth FlyV1 xyz failed"}}',
        'failed auth (withheld) failed'
      ]
    ])('%s', (_name, json, expected) => {
      write(home, 'in.json', json);
      const r = run(['docs_sync_outcome "$(cat "$HOME_DIR/in.json")"']);
      expect(r.stdout.trim()).toBe(expected);
    });
  });

  describe('docs_sync_cdwr', () => {
    it('kills the whole tree and prints a timeout on the deadline', () => {
      write(home, 'node.hang', '');
      const r = run([
        'AGENT_QUEUE_DOCS_DEADLINE=1',
        'docs_sync_cdwr --dry-run',
        'sleep 1',
        'kill -0 "$(cat "$HOME_DIR/child.pid")" 2>/dev/null; print -r -- "alive=$?"'
      ]);
      const out = r.stdout.trim().split('\n');
      expect(JSON.parse(out[0])).toEqual({
        ok: false,
        error: {
          message: 'timed out after 1s, killed; a write may have committed'
        }
      });
      expect(out[1]).not.toBe('alive=0');
    }, 15_000);
  });

  describe('docs_sync', () => {
    const now = () => Math.floor(Date.now() / 1000);
    // A repo whose HEAD changed a.md since the commit live on cdwr-cms
    const setup = () => {
      const [c0, c1] = mkRepo([{ 'a.md': 'two' }]);
      write(home, 'tenant_state.json', rows([started(c0)]));
      return { c0, c1 };
    };
    const sync = () => run(['docs_sync']);

    it('records a dry run with nothing to do and writes nothing', () => {
      const { c1 } = setup();
      write(home, 'dry.json', '{"ok":true,"nothing":"x"}');
      sync();
      expect(state().last).toBe(c1);
      expect(lines('node.calls')).toHaveLength(1);
      expect(file('notice.log')).toBeNull();
    });

    it('runs the real import when the dry run planned work', () => {
      const { c1 } = setup();
      write(home, 'dry.json', '{"ok":true,"dryRun":true}');
      write(home, 'real.json', '{"ok":true,"result":{}}');
      sync();
      expect(lines('node.calls')).toHaveLength(2);
      expect(lines('node.calls')[0]).toContain('--dry-run');
      expect(lines('node.calls')[1]).not.toContain('--dry-run');
      expect(state().last).toBe(c1);
      expect(lines('notice.log')).toHaveLength(1);
      expect(lines('notice.log')[0]).toMatch(/^info docs /);
      expect(lines('own_event.log')).toHaveLength(1);
    });

    it('calls cdwr for the production cdwr-io tenant, unattended', () => {
      setup();
      write(home, 'dry.json', '{"ok":true,"nothing":"x"}');
      sync();
      const call = lines('node.calls')[0];
      expect(call).toContain('docs sync --env production --tenant cdwr-io');
      expect(call).toContain('--yes --json');
    });

    it('writes nothing and notices once when the dry run fails', () => {
      const { c1 } = setup();
      write(
        home,
        'dry.json',
        '{"ok":false,"error":{"message":"conflict: a page was edited"}}'
      );
      sync();
      expect(lines('node.calls')).toHaveLength(1);
      const s = state();
      expect(s.failed).toBe(c1);
      expect(s.last).toBeUndefined();
      expect(lines('notice.log')).toHaveLength(1);
      expect(lines('notice.log')[0]).toMatch(/^action docs /);
      expect(lines('record.log')).toHaveLength(1);
      expect(lines('record.log')[0]).toMatch(/^warn /);
    });

    it('does nothing within the throttle', () => {
      setup();
      write(home, 'docs-sync.json', JSON.stringify({ checkedAt: now() }));
      sync();
      expect(file('node.calls')).toBeNull();
      expect(state().last).toBeUndefined();
    });

    it('holds every import within the retry window, even for a new head', () => {
      const { c0, c1 } = setup();
      const at = now() - 700;
      write(
        home,
        'docs-sync.json',
        JSON.stringify({
          checkedAt: at,
          last: c0,
          failed: 'f'.repeat(40),
          failedAt: at,
          failedWhy: 'boom'
        })
      );
      sync();
      expect(c1).not.toBe('f'.repeat(40));
      expect(file('node.calls')).toBeNull();
      expect(file('notice.log')).toBeNull();
      expect(state().failed).toBe('f'.repeat(40));
      expect(state().failedAt).toBe(at);
    });

    it('fails a real write after a planned dry run with one action notice', () => {
      const { c1 } = setup();
      write(home, 'dry.json', '{"ok":true,"dryRun":true}');
      write(
        home,
        'real.json',
        '{"ok":false,"result":{"summary":"2 of 5 pages written"}}'
      );
      sync();
      expect(lines('node.calls')).toHaveLength(2);
      const s = state();
      expect(s.failed).toBe(c1);
      expect(s.failedWhy).toBe('partly written: 2 of 5 pages written');
      expect(lines('notice.log')).toHaveLength(1);
      expect(lines('notice.log')[0]).toMatch(/^action docs /);
    });

    describe('after the retry window', () => {
      const failedBefore = (why: string) => {
        const { c0 } = setup();
        const at = now() - 4000;
        write(
          home,
          'docs-sync.json',
          JSON.stringify({
            checkedAt: at,
            last: c0,
            failed: 'f'.repeat(40),
            failedAt: at,
            failedWhy: why
          })
        );
        write(
          home,
          'dry.json',
          '{"ok":false,"error":{"message":"conflict: a page was edited"}}'
        );
      };

      it('tries again on a new head but stays quiet on the same reason', () => {
        failedBefore('conflict: a page was edited');
        sync();
        expect(lines('node.calls')).toHaveLength(1);
        expect(file('notice.log')).toBeNull();
        expect(file('record.log')).toBeNull();
        expect(file('own_event.log')).toBeNull();
        expect(state().failedAt).toBeGreaterThan(now() - 100);
      });

      it('notices again on a different reason', () => {
        failedBefore('something else');
        sync();
        expect(lines('node.calls')).toHaveLength(1);
        expect(lines('notice.log')).toHaveLength(1);
        expect(lines('record.log')).toHaveLength(1);
        expect(state().failedWhy).toBe('conflict: a page was edited');
      });
    });

    it('clears the failure on success', () => {
      const { c0, c1 } = setup();
      const at = now() - 4000;
      write(
        home,
        'docs-sync.json',
        JSON.stringify({
          checkedAt: at,
          last: c0,
          failed: c1,
          failedAt: at,
          failedWhy: 'boom'
        })
      );
      write(home, 'dry.json', '{"ok":true,"nothing":"x"}');
      sync();
      const s = state();
      expect(s.last).toBe(c1);
      expect(s.failed).toBeUndefined();
      expect(s.failedAt).toBeUndefined();
      expect(s.failedWhy).toBeUndefined();
    });

    it('does nothing while paused', () => {
      setup();
      write(home, 'paused', '');
      sync();
      expect(file('node.calls')).toBeNull();
      expect(file('docs-sync.json')).toBeNull();
    });
  });
});
