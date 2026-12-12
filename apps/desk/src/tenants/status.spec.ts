import { parseTenantRow } from '@codeware/shared/util/platform-problems';
import { describe, expect, it } from 'vitest';

import {
  appCell,
  certCell,
  compactLine,
  healthCell,
  mailCell,
  mailFacts,
  sessionsCell,
  switchesCell,
  versionCell
} from './cells';
import {
  BEHIND,
  MAIN,
  NOW,
  backupState,
  deployRun,
  domain,
  flag,
  flyApp,
  machine,
  mailApp,
  minutesAgo,
  payload,
  sentry,
  shared,
  sharedMail,
  tenant,
  tenantMail
} from './fixtures';
import {
  DB_CONNECTIONS_WARN_SHARE,
  TENANTS_STALE_MIN,
  isBehind,
  statusOf,
  tenantsView
} from './status';

const statusFor = (over: Parameters<typeof tenant>[1]) =>
  statusOf(parseTenantRow(tenant('acme', over)));

describe('thresholds', () => {
  it('names the limits', () => {
    expect(DB_CONNECTIONS_WARN_SHARE).toBe(0.8);
    expect(TENANTS_STALE_MIN).toBe(30);
  });
});

describe('isBehind', () => {
  it('is behind when the commits differ', () => {
    expect(isBehind(BEHIND, MAIN)).toBe(true);
  });

  it('is not behind on the same commit, abbreviated or not', () => {
    expect(isBehind(MAIN, MAIN)).toBe(false);
    expect(isBehind(MAIN.slice(0, 7), MAIN)).toBe(false);
    expect(isBehind(MAIN, MAIN.slice(0, 7))).toBe(false);
  });

  it('is not behind when either commit is unknown', () => {
    expect(isBehind(null, MAIN)).toBe(false);
    expect(isBehind(BEHIND, null)).toBe(false);
  });
});

describe('statusOf', () => {
  it('is ok for a healthy tenant on main with a switch on', () => {
    expect(statusFor({})).toBe('ok');
  });

  it('is warn when a switch is on and Fly has no app of that kind', () => {
    expect(
      statusFor({ apps: [flyApp('cdwr-headless-acme', 'headless')] })
    ).toBe('warn');
    expect(statusFor({ apps: [], errors: { fly: 'fly offline' } })).toBe('ok');
  });

  it('is down when an app health check fails', () => {
    expect(
      statusFor({
        apps: [
          flyApp('cdwr-cms-acme', 'cms'),
          flyApp('cdwr-headless-acme', 'headless', {
            health: { ok: false, status: 503, ms: 90 }
          })
        ]
      })
    ).toBe('down');
  });

  it('is warn when an app is behind, by its flag and not by the commits', () => {
    const app = (behind: boolean | null) => ({
      apps: [
        flyApp('cdwr-cms-acme', 'cms', {
          machines: [machine({ sha: BEHIND })],
          behind
        })
      ]
    });
    expect(statusFor(app(true))).toBe('warn');
    expect(statusFor(app(false))).toBe('ok');
    expect(statusFor(app(null))).toBe('ok');
  });

  it('is down when an app has no machine, not when its machines are suspended', () => {
    expect(
      statusFor({ apps: [flyApp('cdwr-cms-acme', 'cms', { machines: [] })] })
    ).toBe('down');
    expect(
      statusFor({
        apps: [
          flyApp('cdwr-cms-acme', 'cms', {
            machines: [machine({ state: 'suspended' })]
          })
        ]
      })
    ).toBe('ok');
  });

  it('is warn when a certificate is not ready, not when it is unknown', () => {
    expect(
      statusFor({
        domains: [
          domain('acme.example.com', { certificate: 'Awaiting configuration' })
        ]
      })
    ).toBe('warn');
    expect(
      statusFor({
        domains: [domain('acme.example.com', { certificate: 'missing' })]
      })
    ).toBe('warn');
    expect(
      statusFor({
        domains: [domain('acme.example.com', { certificate: 'unknown' })]
      })
    ).toBe('ok');
    expect(
      statusFor({
        domains: [domain('acme.example.com', { certificate: 'ready' })]
      })
    ).toBe('ok');
  });

  it('warns the shared row from 46 of 57 connections', () => {
    const at = (connections: number) =>
      statusOf(
        parseTenantRow(
          shared({
            db: {
              sizeBytes: null,
              sessions: 20,
              poolerSessions: 3,
              byApplication: {},
              connections,
              limit: 57
            }
          })
        )
      );
    expect(at(45)).toBe('ok');
    expect(at(46)).toBe('warn');
    expect(at(57)).toBe('warn');
  });

  it('is off when no switch of the tenant is on', () => {
    expect(statusFor({ switches: [flag('acme', 'off')] })).toBe('off');
    expect(statusFor({ switches: [] })).toBe('off');
    expect(
      statusFor({
        switches: [flag('acme', 'off'), flag('acme', 'on', 'headless')]
      })
    ).toBe('ok');
  });

  it('is not off when the switches were not read', () => {
    expect(
      statusFor({ switches: [], errors: { switches: 'infisical unreachable' } })
    ).toBe('ok');
  });

  it('never calls the shared row off', () => {
    expect(statusOf(parseTenantRow(shared({ switches: [] })))).toBe('ok');
  });

  it('warns the shared row on a failed deploy and a tenant on an error spike', () => {
    expect(
      statusOf(
        parseTenantRow(shared({ deploy: deployRun({ conclusion: 'failure' }) }))
      )
    ).toBe('warn');
    expect(
      statusFor({ sentry: sentry({ count24h: 30, open24h: 30, count7d: 30 }) })
    ).toBe('warn');
  });

  it('ranks down over warn over off', () => {
    const off = { switches: [flag('acme', 'off')] };
    const behind = {
      apps: [flyApp('cdwr-cms-acme', 'cms', { behind: true })]
    };
    const failing = {
      apps: [
        flyApp('cdwr-cms-acme', 'cms', {
          health: { ok: false, status: 500, ms: 1 }
        })
      ]
    };
    expect(statusFor({ ...off, ...behind })).toBe('warn');
    expect(statusFor({ ...off, ...failing })).toBe('down');
    expect(statusFor({ ...behind, ...failing })).toBe('down');
  });
});

describe('stale backup', () => {
  it('makes the shared row warn, by the clock it is given', () => {
    const row = parseTenantRow(shared({ backup: backupState(30) }));
    expect(statusOf(row, NOW.getTime())).toBe('warn');
    expect(statusOf(row, NOW.getTime() - 10 * 36e5)).toBe('ok');
    const v = tenantsView(payload([shared({ backup: backupState(30) })]), NOW);
    expect(v).toMatchObject({ kind: 'ready', worst: 'warn' });
  });
});

describe('tenantsView', () => {
  it('is loading before the read and empty without a row', () => {
    expect(tenantsView(null, NOW)).toEqual({ kind: 'loading' });
    expect(tenantsView(payload([]), NOW)).toEqual({ kind: 'empty' });
  });

  it('lists the tenants by slug and the shared row apart', () => {
    const v = tenantsView(
      payload([shared(), tenant('zed'), tenant('acme')]),
      NOW
    );
    if (v.kind !== 'ready') throw new Error('not ready');
    expect(v.tenants.map((e) => e.row.key)).toEqual(['acme', 'zed']);
    expect(v.shared?.row.key).toBe('_shared');
    expect(v.main).toBe(MAIN);
  });

  it('takes the worst status of every row, the shared one too', () => {
    const v = tenantsView(
      payload([
        tenant('acme'),
        shared({
          db: {
            sizeBytes: null,
            sessions: 16,
            poolerSessions: 13,
            byApplication: {},
            connections: 50,
            limit: 57
          }
        })
      ]),
      NOW
    );
    expect(v).toMatchObject({ kind: 'ready', worst: 'warn' });
  });

  it('lists the problems of every row, worst first', () => {
    const v = tenantsView(
      payload([
        tenant('acme', {
          apps: [flyApp('cdwr-cms-acme', 'cms', { behind: true })]
        }),
        shared({
          db: {
            sizeBytes: null,
            sessions: 16,
            poolerSessions: 13,
            byApplication: {},
            connections: 50,
            limit: 57
          }
        }),
        tenant('zed', {
          apps: [flyApp('cdwr-cms-zed', 'cms', { machines: [] })]
        })
      ]),
      NOW
    );
    if (v.kind !== 'ready') throw new Error('not ready');
    expect(v.problems.map((p) => p.key)).toEqual([
      'zed:down:cdwr-cms-zed',
      '_shared:connections',
      'acme:behind:cdwr-cms-acme'
    ]);
  });

  it('does not let an off tenant colour the rest', () => {
    const off = tenant('zed', { switches: [flag('zed', 'off')] });
    expect(tenantsView(payload([tenant('acme'), off]), NOW)).toMatchObject({
      worst: 'ok'
    });
    expect(tenantsView(payload([off]), NOW)).toMatchObject({ worst: 'off' });
  });

  it('is stale once the newest row is older than 30 minutes', () => {
    const at = (min: number) =>
      tenantsView(
        payload([
          tenant('acme', { at: minutesAgo(min + 20) }),
          tenant('zed', { at: minutesAgo(min) })
        ]),
        NOW
      );
    expect(at(TENANTS_STALE_MIN)).toMatchObject({ stale: false, ageMin: 30 });
    expect(at(TENANTS_STALE_MIN + 1)).toMatchObject({
      stale: true,
      ageMin: 31
    });
  });

  it('is stale when no time parses', () => {
    expect(
      tenantsView(payload([tenant('acme', { at: 'never' })]), NOW)
    ).toMatchObject({ stale: true, ageMin: null });
  });
});

describe('cells', () => {
  const row = (over: Parameters<typeof tenant>[1] = {}) =>
    parseTenantRow(tenant('acme', over));

  it('shows an app by its health, or a dash', () => {
    expect(appCell(row(), 'cms')).toEqual({ text: 'ok', tone: 'ok' });
    expect(appCell(row({ apps: [] }), 'cms')).toEqual({
      text: '–',
      tone: 'muted'
    });
    expect(
      appCell(
        row({
          apps: [
            flyApp('cdwr-cms-acme', 'cms', {
              health: { ok: false, status: 500, ms: 1 }
            })
          ]
        }),
        'cms'
      )
    ).toEqual({ text: 'down', tone: 'bad' });
    expect(
      appCell(
        row({ apps: [flyApp('cdwr-cms-acme', 'cms', { health: null })] }),
        'cms'
      )
    ).toEqual({ text: 'unknown', tone: 'muted' });
  });

  it('shows the version against main', () => {
    expect(versionCell(row(), MAIN)).toEqual({ text: 'current', tone: 'ok' });
    expect(
      versionCell(
        row({
          apps: [
            flyApp('cdwr-cms-acme', 'cms', {
              machines: [machine({ sha: BEHIND })],
              behind: true
            })
          ]
        }),
        MAIN
      )
    ).toEqual({ text: 'behind', tone: 'wait' });
    // Another commit than main's is current when no change since it affects the app
    expect(
      versionCell(
        row({
          apps: [
            flyApp('cdwr-cms-acme', 'cms', {
              machines: [machine({ sha: BEHIND })],
              behind: false
            })
          ]
        }),
        MAIN
      )
    ).toEqual({ text: 'current', tone: 'ok' });
    // Unknown: the commit, short
    expect(
      versionCell(
        row({
          apps: [
            flyApp('cdwr-cms-acme', 'cms', {
              machines: [machine({ sha: BEHIND })],
              behind: null
            })
          ]
        }),
        MAIN
      )
    ).toEqual({ text: 'bbbbbbb', tone: 'muted' });
    expect(versionCell(row(), null)).toEqual({
      text: 'aaaaaaa',
      tone: 'muted'
    });
    expect(
      versionCell(
        row({
          apps: [
            flyApp('cdwr-cms-acme', 'cms', {
              machines: [machine({ sha: null })]
            })
          ]
        }),
        MAIN
      )
    ).toEqual({ text: '–', tone: 'muted' });
  });

  it('counts the failing health checks', () => {
    expect(healthCell(row())).toEqual({ text: 'ok', tone: 'ok' });
    expect(
      healthCell(
        row({
          apps: [
            flyApp('cdwr-cms-acme', 'cms', {
              health: { ok: false, status: 500, ms: 1 }
            }),
            flyApp('cdwr-headless-acme', 'headless', {
              health: { ok: false, status: 0, ms: 1 }
            })
          ]
        })
      )
    ).toEqual({ text: '2 failing', tone: 'bad' });
    expect(healthCell(row({ apps: [] }))).toEqual({ text: '–', tone: 'muted' });
  });

  it('shows the certificates', () => {
    expect(certCell(row())).toEqual({ text: 'ready', tone: 'ok' });
    expect(
      certCell(
        row({
          domains: [
            domain('a.example.com', { certificate: 'missing' }),
            domain('b.example.com')
          ]
        })
      )
    ).toEqual({ text: '1 not ready', tone: 'wait' });
    expect(
      certCell(
        row({ domains: [domain('a.example.com', { certificate: 'unknown' })] })
      )
    ).toEqual({ text: 'unknown', tone: 'muted' });
    expect(certCell(row({ domains: [] }))).toEqual({
      text: '–',
      tone: 'muted'
    });
  });

  it('shows the shared connections against the limit, a tenant its own sessions by app name', () => {
    const sharedRow = parseTenantRow(shared());
    expect(sessionsCell(sharedRow, sharedRow.db)).toEqual({
      text: '3 of 57',
      tone: 'ok'
    });
    const connected = (connections: number) =>
      parseTenantRow(
        shared({
          db: {
            sizeBytes: null,
            sessions: 20,
            byApplication: {},
            connections,
            limit: 57
          }
        })
      );
    const busy = connected(46);
    expect(sessionsCell(busy, busy.db).tone).toBe('wait');
    const full = connected(57);
    expect(sessionsCell(full, full.db)).toEqual({
      text: '57 of 57',
      tone: 'bad'
    });
    const quiet = connected(45);
    expect(sessionsCell(quiet, quiet.db)).toEqual({
      text: '45 of 57',
      tone: 'ok'
    });
    const old = parseTenantRow(
      shared({ db: { sizeBytes: null, sessions: 14, byApplication: {} } })
    );
    expect(sessionsCell(old, old.db)).toEqual({ text: '14', tone: 'muted' });
    const db = {
      sizeBytes: null,
      sessions: 5,
      pooler: 3,
      byApplication: { 'cdwr-cms-acme': 2, 'cdwr-headless-acme': 1 },
      connections: 3,
      limit: 57,
      peak: null,
      opened: null
    };
    expect(sessionsCell(row(), db)).toEqual({ text: '3', tone: 'muted' });
    expect(sessionsCell(row(), null)).toEqual({ text: '–', tone: 'muted' });
  });

  it('counts the switches on and off', () => {
    expect(switchesCell(row())).toEqual({ text: '1 on', tone: 'ok' });
    expect(
      switchesCell(
        row({ switches: [flag('acme', 'on'), flag('acme', 'off', 'headless')] })
      )
    ).toEqual({ text: '1 on · 1 off', tone: 'ok' });
    expect(switchesCell(row({ switches: [flag('acme', 'off')] }))).toEqual({
      text: '0 on · 1 off',
      tone: 'muted'
    });
    expect(switchesCell(row({ switches: [] }))).toEqual({
      text: '–',
      tone: 'muted'
    });
  });

  it('says the mail of a tenant and of the shared row', () => {
    const mail = (over: Parameters<typeof tenant>[1]) =>
      parseTenantRow(tenant('acme', over)).mail;
    expect(mailCell(mail({}), NOW)).toEqual({ text: '–', tone: 'muted' });
    expect(mailCell(mail({ mail: tenantMail() }), NOW)).toEqual({
      text: 'sent 10 min ago · default sender',
      tone: 'ok'
    });
    expect(
      mailCell(
        mail({
          mail: tenantMail({
            sender: {
              kind: 'own',
              address: 'info@acme.example.com',
              domain: 'acme.example.com'
            }
          })
        }),
        NOW
      ).text
    ).toBe('sent 10 min ago · info@acme.example.com');
    expect(
      mailCell(
        mail({
          mail: tenantMail({
            app: mailApp('cdwr-cms-acme', { enabled: false })
          })
        }),
        NOW
      )
    ).toEqual({ text: 'disabled · default sender', tone: 'wait' });
    expect(
      mailCell(
        mail({
          mail: tenantMail({
            app: mailApp('cdwr-cms-acme', {
              lastFailureAt: minutesAgo(2),
              failedDay: 3
            })
          })
        }),
        NOW
      )
    ).toEqual({
      text: 'sent 10 min ago · 3 failed · default sender',
      tone: 'bad'
    });
    expect(
      mailCell(mail({ mail: { app: null, sender: { kind: 'default' } } }), NOW)
    ).toEqual({ text: 'no app · default sender', tone: 'muted' });
    const host = (total: number) =>
      mailCell(parseTenantRow(shared({ mail: sharedMail(total) })).mail, NOW);
    expect(host(239)).toEqual({
      text: 'sent 10 min ago · 239 / 300 today',
      tone: 'ok'
    });
    expect(host(240).tone).toBe('wait');
  });

  it('lists the mail facts for the pane', () => {
    const facts = (over: Parameters<typeof tenant>[1]) =>
      mailFacts(parseTenantRow(tenant('acme', over)).mail, NOW);
    expect(facts({})).toEqual([]);
    expect(
      facts({
        mail: tenantMail({
          app: mailApp('cdwr-cms-acme', {
            lastFailureAt: minutesAgo(2),
            lastFailureCode: 'EAUTH',
            failedDay: 1
          })
        })
      })
    ).toEqual([
      {
        label: 'Mail',
        value:
          'enabled · last sent 10 min ago · 1 failed today · last failure 2 min ago (EAUTH)'
      },
      { label: 'Mail relay', value: 'smtp-relay.brevo.com:587' },
      { label: 'Mail sender', value: 'default sender' }
    ]);
    expect(
      mailFacts(parseTenantRow(shared({ mail: sharedMail(12) })).mail, NOW).at(
        -1
      )
    ).toEqual({ label: 'Mail today', value: '12 of 300 sent' });
  });

  it('names the apps in the compact line', () => {
    expect(compactLine(row(), MAIN)).toBe(
      'cms ok · headless ok · version current'
    );
    expect(compactLine(row({ apps: [] }), MAIN)).toBe('');
  });
});
