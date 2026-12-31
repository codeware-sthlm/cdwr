import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

// The Sentry triage run lives in triage.sh, which run.sh sources; the desk's triage request, the
// main flow's calls and the --check lines stay in run.sh
const TRIAGE = readFileSync(
  fileURLToPath(new URL('../../../agent-queue/triage.sh', import.meta.url)),
  'utf8'
);
const SCRIPT = readFileSync(
  fileURLToPath(new URL('../../../agent-queue/run.sh', import.meta.url)),
  'utf8'
);

describe('triage.sh triage session', () => {
  // The triage_* functions from triage.sh, triage_request and triage_request_check from run.sh
  const fn = (name: string) =>
    `${TRIAGE}\n${SCRIPT}`.match(
      new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm')
    )?.[0] ?? '';
  requireTools('zsh', 'jq');
  let home: string;

  const iso = (minutesAgo: number) =>
    new Date(Date.now() - minutesAgo * 60_000).toISOString();
  const told = (minutesAgo: number) => ({ at: iso(minutesAgo), sent: true });
  const read = (name: string) => readFileSync(join(home, name), 'utf8');

  const gate = (files: Record<string, string> = {}) => {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(home, name), content);
    }
    return spawnSync(
      'zsh',
      [
        '-c',
        [`HOME_DIR="${home}"`, fn('triage_gate'), 'triage_gate'].join('\n')
      ],
      { encoding: 'utf8' }
    ).stdout.trim();
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'triage-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  describe('the gate', () => {
    it('has none new without the alerts file or a new-issue key', () => {
      expect(gate()).toBe('none new');
      expect(
        gate({
          'platform-alerts.json': JSON.stringify({ 'a:down:cdwr-cms': told(5) })
        })
      ).toBe('none new');
    });

    it('is due with the new issues oldest first, per-row keys folded in', () => {
      const alerts = {
        'new-issue:CMS-3': told(10),
        'a:new-issue:CMS-2': told(30),
        'b:new-issue:CMS-2': told(20),
        'a:down:cdwr-cms': told(5)
      };
      expect(gate({ 'platform-alerts.json': JSON.stringify(alerts) })).toBe(
        'due CMS-2,CMS-3'
      );
    });

    it('leaves out an issue sentry-triage.json names, whatever its verdict', () => {
      const alerts = {
        'new-issue:CMS-2': told(30),
        'new-issue:CMS-3': told(10)
      };
      expect(
        gate({
          'platform-alerts.json': JSON.stringify(alerts),
          'sentry-triage.json': JSON.stringify({
            'CMS-2': { at: iso(20), verdict: 'tried', attempts: 1 }
          })
        })
      ).toBe('due CMS-3');
    });

    it('is due again for a retry and for a legacy tried with no attempts, not for a gave-up or a counted tried, one at a time', () => {
      const alerts = Object.fromEntries(
        [1, 2, 3, 4, 5].map((n) => [`new-issue:CMS-${n}`, told(60 - n)])
      );
      expect(
        gate({
          'platform-alerts.json': JSON.stringify(alerts),
          'sentry-triage.json': JSON.stringify({
            'CMS-1': { at: iso(50), verdict: 'retry', attempts: 1 },
            'CMS-2': { at: iso(50), verdict: 'tried' },
            'CMS-3': { at: iso(50), verdict: 'gave-up', attempts: 3 },
            'CMS-4': { at: iso(50), verdict: 'tried', attempts: 2 },
            'CMS-5': { at: iso(50), verdict: 'bug', ticket: 'COD-9' }
          })
        })
      ).toBe('due CMS-1');
      expect(
        gate({
          'platform-alerts.json': JSON.stringify(alerts),
          'sentry-triage.json': JSON.stringify({
            'CMS-1': { at: iso(50), verdict: 'gave-up', attempts: 3 },
            'CMS-2': { at: iso(40), verdict: 'tried' },
            'CMS-3': { at: iso(50), verdict: 'gave-up', attempts: 3 },
            'CMS-4': { at: iso(50), verdict: 'tried', attempts: 2 },
            'CMS-5': { at: iso(50), verdict: 'bug', ticket: 'COD-9' }
          })
        })
      ).toBe('due CMS-2');
    });

    it('is due for a retry whose alert key is gone, with no alerts file at all', () => {
      expect(
        gate({
          'sentry-triage.json': JSON.stringify({
            'CMS-7': { at: iso(90), verdict: 'retry', attempts: 1 }
          })
        })
      ).toBe('due CMS-7');
    });

    it('is due for a crashed tried an hour old with attempts left, not a fresh one or a third attempt', () => {
      const triaged = (at: number, attempts: number) =>
        JSON.stringify({
          'CMS-7': { at: iso(at), verdict: 'tried', attempts }
        });
      expect(gate({ 'sentry-triage.json': triaged(90, 2) })).toBe('due CMS-7');
      expect(gate({ 'sentry-triage.json': triaged(30, 1) })).toBe('none new');
      expect(gate({ 'sentry-triage.json': triaged(90, 3) })).toBe('none new');
    });

    it('runs a retry alone, the oldest, ahead of new issues', () => {
      expect(
        gate({
          'platform-alerts.json': JSON.stringify({
            'new-issue:CMS-1': told(300),
            'new-issue:CMS-2': told(200)
          }),
          'sentry-triage.json': JSON.stringify({
            'CMS-8': { at: iso(100), verdict: 'retry', attempts: 1 },
            'CMS-9': { at: iso(120), verdict: 'retry', attempts: 1 }
          })
        })
      ).toBe('due CMS-9');
    });

    it('still holds the hour for a retry', () => {
      const now = Math.floor(Date.now() / 1000);
      expect(
        gate({
          'platform-alerts.json': JSON.stringify({
            'new-issue:CMS-2': told(30)
          }),
          'sentry-triage.json': JSON.stringify({
            'CMS-2': { at: iso(20), verdict: 'retry', attempts: 1 }
          }),
          'triage-ran-at': `${now - 600}\n`
        })
      ).toBe('held, 1 new, ran 10 min ago');
    });

    it('takes at most 5 issues a run', () => {
      const alerts = Object.fromEntries(
        [1, 2, 3, 4, 5, 6, 7].map((n) => [`new-issue:CMS-${n}`, told(60 - n)])
      );
      expect(gate({ 'platform-alerts.json': JSON.stringify(alerts) })).toBe(
        'due CMS-1,CMS-2,CMS-3,CMS-4,CMS-5'
      );
    });

    it('holds for an hour after a run, then is due', () => {
      const files = {
        'platform-alerts.json': JSON.stringify({ 'new-issue:CMS-2': told(5) })
      };
      const now = Math.floor(Date.now() / 1000);
      expect(gate({ ...files, 'triage-ran-at': `${now - 600}\n` })).toBe(
        'held, 1 new, ran 10 min ago'
      );
      expect(gate({ ...files, 'triage-ran-at': `${now - 3700}\n` })).toBe(
        'due CMS-2'
      );
    });

    it('runs nothing when a state file does not parse', () => {
      const alerts = JSON.stringify({ 'new-issue:CMS-2': told(5) });
      expect(
        gate({ 'platform-alerts.json': alerts, 'sentry-triage.json': '{' })
      ).toBe('unavailable, a state file did not parse');
      expect(
        gate({ 'platform-alerts.json': alerts, 'sentry-triage.json': '[]' })
      ).toBe('unavailable, a state file did not parse');
    });

    it('takes only a short id of its own characters', () => {
      expect(
        gate({
          'platform-alerts.json': JSON.stringify({
            'new-issue:CMS-2 $(id)': told(5),
            'new-issue:cms-2': told(5)
          })
        })
      ).toBe('none new');
    });

    describe('lasting issues', () => {
      const days = (n: number) => iso(n * 24 * 60);
      const lasting = (
        issues: Record<
          string,
          { reason: string; firstSeen: string; lastSeen?: string }
        >,
        at = iso(10)
      ) =>
        JSON.stringify({
          at,
          issues: Object.fromEntries(
            Object.entries(issues).map(([id, v]) => [
              id,
              { lastSeen: iso(5), ...v, count: 181 }
            ])
          )
        });

      it('is due for a lasting issue sentry-triage.json does not name, oldest first seen first', () => {
        expect(
          gate({
            'sentry-lasting.json': lasting({
              'CMS-2Y': { reason: 'ongoing', firstSeen: days(20) },
              'CMS-1A': { reason: 'escalating', firstSeen: days(3) },
              'CMS-1B': { reason: 'regressed', firstSeen: days(40) }
            })
          })
        ).toBe('due CMS-1B,CMS-2Y,CMS-1A');
      });

      it('takes a regression again once its final verdict is over 8 days old', () => {
        const triaged = (verdict: string, ageDays: number) =>
          JSON.stringify({
            'CMS-1B': { at: days(ageDays), verdict, ticket: 'COD-9' }
          });
        const files = {
          'sentry-lasting.json': lasting({
            'CMS-1B': {
              reason: 'regressed',
              firstSeen: days(40),
              lastSeen: days(10)
            }
          })
        };
        expect(
          gate({ ...files, 'sentry-triage.json': triaged('bug', 8.5) })
        ).toBe('due CMS-1B');
        expect(
          gate({ ...files, 'sentry-triage.json': triaged('resolved', 8.5) })
        ).toBe('due CMS-1B');
        expect(
          gate({ ...files, 'sentry-triage.json': triaged('bug', 7.5) })
        ).toBe('none new');
        expect(
          gate({ ...files, 'sentry-triage.json': triaged('bug', 6) })
        ).toBe('none new');
      });

      describe('an issue recorded resolved', () => {
        const resolved = (ageDays: number) =>
          JSON.stringify({
            'CMS-1B': { at: days(ageDays), verdict: 'resolved' }
          });
        const seen = (reason: string, lastSeen: string) => ({
          'sentry-lasting.json': lasting({
            'CMS-1B': { reason, firstSeen: days(40), lastSeen }
          })
        });

        it('is due at once when it was seen after the record', () => {
          expect(
            gate({
              ...seen('regressed', iso(5)),
              'sentry-triage.json': resolved(1)
            })
          ).toBe('due CMS-1B');
          expect(
            gate({
              ...seen('escalating', iso(5)),
              'sentry-triage.json': resolved(1)
            })
          ).toBe('due CMS-1B');
        });

        it('is held when it was last seen before the record', () => {
          expect(
            gate({
              ...seen('regressed', days(2)),
              'sentry-triage.json': resolved(1)
            })
          ).toBe('none new');
        });

        it('is not due early when it is ongoing', () => {
          expect(
            gate({
              ...seen('ongoing', iso(5)),
              'sentry-triage.json': resolved(1)
            })
          ).toBe('none new');
        });

        it('is not due early for any other final verdict while it escalates', () => {
          expect(
            gate({
              ...seen('escalating', iso(5)),
              'sentry-triage.json': JSON.stringify({
                'CMS-1B': { at: days(1), verdict: 'bug', ticket: 'COD-9' }
              })
            })
          ).toBe('none new');
        });
      });

      describe('a regression after its final verdict', () => {
        const triaged = (verdict: string, ageDays = 1) =>
          JSON.stringify({
            'CMS-1B': { at: days(ageDays), verdict, ticket: 'COD-9' }
          });
        const seen = (reason: string, lastSeen: string, at?: string) => ({
          'sentry-lasting.json': lasting(
            { 'CMS-1B': { reason, firstSeen: days(40), lastSeen } },
            at
          )
        });

        it.each(['bug', 'transient', 'noise', 'resolved'])(
          'is due at once after a %s verdict when it was seen after it',
          (verdict) => {
            expect(
              gate({
                ...seen('regressed', iso(5)),
                'sentry-triage.json': triaged(verdict)
              })
            ).toBe('due CMS-1B');
          }
        );

        it('is held when the verdict is itself a re-triage, until it is 8 days old', () => {
          const back = (ageDays: number) =>
            JSON.stringify({
              'CMS-1B': {
                at: days(ageDays),
                verdict: 'bug',
                ticket: 'COD-9',
                back: true
              }
            });
          expect(
            gate({
              ...seen('regressed', iso(5)),
              'sentry-triage.json': back(1)
            })
          ).toBe('none new');
          expect(
            gate({
              ...seen('regressed', iso(5)),
              'sentry-triage.json': back(8.5)
            })
          ).toBe('due CMS-1B');
        });

        it('is held after a dismissed verdict, until it is 8 days old', () => {
          for (const reason of ['regressed', 'escalating']) {
            expect(
              gate({
                ...seen(reason, iso(5)),
                'sentry-triage.json': triaged('dismissed', 1)
              })
            ).toBe('none new');
          }
          expect(
            gate({
              ...seen('regressed', iso(5)),
              'sentry-triage.json': triaged('dismissed', 8.5)
            })
          ).toBe('due CMS-1B');
        });

        it('is held when a resolved verdict is itself a re-triage', () => {
          const back = (ageDays: number) =>
            JSON.stringify({
              'CMS-1B': { at: days(ageDays), verdict: 'resolved', back: true }
            });
          for (const reason of ['regressed', 'escalating']) {
            expect(
              gate({
                ...seen(reason, iso(5)),
                'sentry-triage.json': back(1)
              })
            ).toBe('none new');
          }
          expect(
            gate({
              ...seen('regressed', iso(5)),
              'sentry-triage.json': back(8.5)
            })
          ).toBe('due CMS-1B');
        });

        it('is held when it was last seen before the verdict', () => {
          expect(
            gate({
              ...seen('regressed', days(2)),
              'sentry-triage.json': triaged('bug')
            })
          ).toBe('none new');
        });

        it('is held while it only escalates, or is ongoing, after a fresh verdict', () => {
          for (const reason of ['escalating', 'ongoing']) {
            expect(
              gate({
                ...seen(reason, iso(5)),
                'sentry-triage.json': triaged('bug')
              })
            ).toBe('none new');
          }
        });

        it('is held when the lasting file is over 2 hours old', () => {
          expect(
            gate({
              ...seen('regressed', iso(5), iso(130)),
              'sentry-triage.json': triaged('bug')
            })
          ).toBe('none new');
        });
      });

      it('takes an ongoing issue again only once its final verdict is over 30 days old', () => {
        const triaged = (ageDays: number) =>
          JSON.stringify({
            'CMS-2Y': { at: days(ageDays), verdict: 'bug', ticket: 'COD-1073' }
          });
        const files = {
          'sentry-lasting.json': lasting({
            'CMS-2Y': { reason: 'ongoing', firstSeen: days(60) }
          })
        };
        expect(gate({ ...files, 'sentry-triage.json': triaged(8) })).toBe(
          'none new'
        );
        expect(gate({ ...files, 'sentry-triage.json': triaged(31) })).toBe(
          'due CMS-2Y'
        );
      });

      it('never takes a gave-up or a counted tried back from the lasting file', () => {
        expect(
          gate({
            'sentry-lasting.json': lasting({
              'CMS-1B': { reason: 'regressed', firstSeen: days(40) },
              'CMS-1C': { reason: 'ongoing', firstSeen: days(40) }
            }),
            'sentry-triage.json': JSON.stringify({
              'CMS-1B': { at: days(60), verdict: 'gave-up', attempts: 3 },
              'CMS-1C': { at: iso(20), verdict: 'tried', attempts: 1 }
            })
          })
        ).toBe('none new');
      });

      it('ignores a lasting file over 2 hours old', () => {
        expect(
          gate({
            'sentry-lasting.json': lasting(
              { 'CMS-2Y': { reason: 'ongoing', firstSeen: days(20) } },
              iso(130)
            )
          })
        ).toBe('none new');
      });

      it('puts new issues first and lasting ones after, at most 5 in all, a retry still alone', () => {
        const files = {
          'platform-alerts.json': JSON.stringify({
            'new-issue:CMS-3': told(10),
            'new-issue:CMS-4': told(20)
          }),
          'sentry-lasting.json': lasting(
            Object.fromEntries(
              [1, 2, 3, 4, 5].map((n) => [
                `CMS-L${n}`,
                { reason: 'ongoing', firstSeen: days(10 + n) }
              ])
            )
          )
        };
        expect(gate(files)).toBe('due CMS-4,CMS-3,CMS-L5,CMS-L4,CMS-L3');
        expect(
          gate({
            ...files,
            'sentry-triage.json': JSON.stringify({
              'CMS-9': { at: iso(100), verdict: 'retry', attempts: 1 }
            })
          })
        ).toBe('due CMS-9');
      });

      it('lists an issue that is both new and lasting once', () => {
        expect(
          gate({
            'platform-alerts.json': JSON.stringify({
              'new-issue:CMS-3': told(10)
            }),
            'sentry-lasting.json': lasting({
              'CMS-3': { reason: 'escalating', firstSeen: iso(600) }
            })
          })
        ).toBe('due CMS-3');
      });

      it('takes only a short id of its own characters, and runs nothing when the file does not parse', () => {
        expect(
          gate({
            'sentry-lasting.json': lasting({
              'CMS-2 $(id)': { reason: 'ongoing', firstSeen: days(20) }
            })
          })
        ).toBe('none new');
        expect(gate({ 'sentry-lasting.json': '{' })).toBe(
          'unavailable, a state file did not parse'
        );
      });
    });
  });

  describe('a triage asked from the desk', () => {
    const check = (id: string, triaged?: string) => {
      if (triaged !== undefined)
        writeFileSync(join(home, 'sentry-triage.json'), triaged);
      return spawnSync(
        'zsh',
        [
          '-c',
          [
            `HOME_DIR="${home}"`,
            fn('triage_request_check'),
            'triage_request_check "$1"'
          ].join('\n'),
          'zsh',
          id
        ],
        { encoding: 'utf8' }
      ).stdout.trim();
    };

    it('may queue an issue the file does not name, or no file at all', () => {
      expect(check('CMS-2Z')).toBe('ok');
      expect(
        check('CMS-2Z', JSON.stringify({ 'CMS-30': { verdict: 'bug' } }))
      ).toBe('ok');
    });

    it('may queue an issue that gave up', () => {
      expect(
        check(
          'CMS-2Z',
          JSON.stringify({ 'CMS-2Z': { verdict: 'gave-up', attempts: 3 } })
        )
      ).toBe('ok');
    });

    it.each(['bug', 'transient', 'noise'])(
      'refuses an issue triaged as %s',
      (verdict) => {
        expect(check('CMS-2Z', JSON.stringify({ 'CMS-2Z': { verdict } }))).toBe(
          `already triaged: ${verdict}`
        );
      }
    );

    it.each(['retry', 'tried'])('refuses an issue already %s', (verdict) => {
      expect(
        check('CMS-2Z', JSON.stringify({ 'CMS-2Z': { verdict, attempts: 1 } }))
      ).toBe('already queued');
    });

    it.each(['cms-2z', 'CMS 2Z', 'CMS-2Z;rm', '', '2Z'])(
      'refuses the short id %j',
      (id) => {
        expect(check(id)).toBe('bad short id');
      }
    );

    it('refuses when the file does not parse', () => {
      expect(check('CMS-2Z', '{not json')).toBe(
        'sentry-triage.json does not parse'
      );
      expect(check('CMS-2Z', '[]')).toBe('sentry-triage.json does not parse');
    });

    it('may queue an issue resolved in Sentry when it was read, for one reopened since', () => {
      expect(
        check(
          'CMS-2Z',
          JSON.stringify({
            'CMS-2Z': { verdict: 'resolved', status: 'resolved' }
          })
        )
      ).toBe('ok');
    });

    describe('a regression after its final verdict', () => {
      const triaged = JSON.stringify({
        'CMS-2Z': { at: iso(60), verdict: 'bug', ticket: 'COD-9' }
      });
      const lasting = (
        reason: string,
        lastSeen: string,
        at = iso(10)
      ): string =>
        JSON.stringify({
          at,
          issues: { 'CMS-2Z': { reason, lastSeen, firstSeen: iso(9999) } }
        });
      const checkWith = (file: string | null, triagedFile = triaged) => {
        if (file !== null)
          writeFileSync(join(home, 'sentry-lasting.json'), file);
        return check('CMS-2Z', triagedFile);
      };

      it.each(['bug', 'transient', 'noise'])(
        'may queue an issue triaged as %s that was seen again after it',
        (verdict) => {
          expect(
            checkWith(
              lasting('regressed', iso(5)),
              JSON.stringify({ 'CMS-2Z': { at: iso(60), verdict } })
            )
          ).toBe('ok');
        }
      );

      it('refuses one whose verdict is itself a re-triage', () => {
        expect(
          checkWith(
            lasting('regressed', iso(5)),
            JSON.stringify({
              'CMS-2Z': { at: iso(60), verdict: 'bug', back: true }
            })
          )
        ).toBe('already triaged: bug');
      });

      it('refuses one last seen before its verdict', () => {
        expect(checkWith(lasting('regressed', iso(120)))).toBe(
          'already triaged: bug'
        );
      });

      it('refuses one that only escalates or is ongoing', () => {
        expect(checkWith(lasting('escalating', iso(5)))).toBe(
          'already triaged: bug'
        );
        expect(checkWith(lasting('ongoing', iso(5)))).toBe(
          'already triaged: bug'
        );
      });

      it('refuses on a lasting file over 2 hours old', () => {
        expect(checkWith(lasting('regressed', iso(5), iso(130)))).toBe(
          'already triaged: bug'
        );
      });

      it('refuses when the lasting file does not parse or lists no issues object', () => {
        expect(checkWith('{')).toBe('already triaged: bug');
        expect(checkWith('[]')).toBe('already triaged: bug');
        expect(checkWith(JSON.stringify({ at: iso(10), issues: [] }))).toBe(
          'already triaged: bug'
        );
      });

      it('refuses without a lasting file', () => {
        rmSync(join(home, 'sentry-lasting.json'), { force: true });
        expect(checkWith(null)).toBe('already triaged: bug');
      });

      it('still refuses a short id that is not one', () => {
        writeFileSync(
          join(home, 'sentry-lasting.json'),
          lasting('regressed', iso(5))
        );
        expect(check('cms-2z', triaged)).toBe('bad short id');
      });

      it('is re-checked as ok by triage_take_requests', () => {
        writeFileSync(join(home, 'sentry-triage.json'), triaged);
        writeFileSync(
          join(home, 'sentry-lasting.json'),
          lasting('regressed', iso(5))
        );
        take(['CMS-2Z']);
        expect(JSON.parse(read('sentry-triage.json'))['CMS-2Z']).toMatchObject({
          verdict: 'retry',
          attempts: 0,
          desk: true
        });
      });
    });

    it('may queue a tried issue stuck on its last attempt', () => {
      expect(
        check(
          'CMS-2Z',
          JSON.stringify({ 'CMS-2Z': { verdict: 'tried', attempts: 3 } })
        )
      ).toBe('ok');
    });

    const take = (ids: string[]) =>
      spawnSync(
        'zsh',
        [
          '-c',
          [
            `HOME_DIR="${home}"`,
            'note() { :; }',
            fn('triage_request_check'),
            fn('triage_request'),
            fn('triage_save'),
            fn('triage_take_requests'),
            ...ids.map((id) => `triage_request ${id}`),
            'triage_take_requests'
          ].join('\n')
        ],
        { encoding: 'utf8' }
      );

    it('queues a request as a desk retry with no attempt spent, which the gate runs', () => {
      writeFileSync(
        join(home, 'sentry-triage.json'),
        JSON.stringify({
          'CMS-2Z': { verdict: 'gave-up', attempts: 3, note: 'timed out' },
          'CMS-30': { verdict: 'bug', ticket: 'COD-1' }
        })
      );
      take(['CMS-2Z', 'CMS-30']);
      const triaged = JSON.parse(read('sentry-triage.json'));
      expect(triaged['CMS-2Z']).toEqual({
        verdict: 'retry',
        attempts: 0,
        desk: true,
        at: expect.any(String)
      });
      // A verdict that landed after the ack wins: the request is dropped
      expect(triaged['CMS-30']).toEqual({ verdict: 'bug', ticket: 'COD-1' });
      expect(readdirSync(join(home, 'triage-requests'))).toEqual([]);
      expect(gate()).toBe('due CMS-2Z');
    });

    it('keeps a final verdict as prev and marks the retry back, so the run that follows keeps it', () => {
      const old = { at: iso(60), verdict: 'bug', ticket: 'COD-9' };
      writeFileSync(
        join(home, 'sentry-triage.json'),
        JSON.stringify({ 'CMS-2Z': old })
      );
      writeFileSync(
        join(home, 'sentry-lasting.json'),
        JSON.stringify({
          at: iso(10),
          issues: {
            'CMS-2Z': {
              reason: 'regressed',
              firstSeen: iso(9999),
              lastSeen: iso(5)
            }
          }
        })
      );
      take(['CMS-2Z']);
      expect(JSON.parse(read('sentry-triage.json'))['CMS-2Z']).toEqual({
        verdict: 'retry',
        attempts: 0,
        desk: true,
        at: expect.any(String),
        prev: old,
        back: true
      });
    });

    it('leaves no request for a bad short id', () => {
      expect(take(['cms-2z']).status).toBe(0);
      expect(existsSync(join(home, 'sentry-triage.json'))).toBe(false);
    });

    it('keeps a desk request whose attempt is given back, and its flag through the stamp', () => {
      writeFileSync(
        join(home, 'sentry-triage.json'),
        JSON.stringify({
          'CMS-2Z': { verdict: 'retry', attempts: 0, desk: true, at: iso(5) },
          'CMS-31': { verdict: 'retry', attempts: 0, at: iso(5) }
        })
      );
      const stamp = TRIAGE.match(
        /\n {2}(triage_save --arg ids "\$ids" --arg at [\s\S]*?\)\)\)' \|\|)/
      )?.[1];
      expect(stamp).toBeDefined();
      spawnSync(
        'zsh',
        [
          '-c',
          [
            `HOME_DIR="${home}"`,
            fn('triage_save'),
            fn('triage_unstamp'),
            'ids=CMS-2Z,CMS-31',
            `${stamp} exit 1`,
            'triage_unstamp CMS-2Z,CMS-31'
          ].join('\n')
        ],
        { encoding: 'utf8' }
      );
      expect(JSON.parse(read('sentry-triage.json'))).toEqual({
        'CMS-2Z': {
          verdict: 'retry',
          attempts: 0,
          desk: true,
          at: expect.any(String)
        }
      });
    });

    it('is defined above the apply_commands call, which runs before the rest is read', () => {
      const call = SCRIPT.indexOf('$platform || apply_commands');
      expect(SCRIPT.indexOf('\ntriage_request_check() {')).toBeLessThan(call);
      expect(SCRIPT.indexOf('\ntriage_request() {')).toBeLessThan(call);
    });

    it('takes the desk requests under the run lock, before the gate', () => {
      const idle = SCRIPT.indexOf(
        '  triage_take_requests\n  triage="$(triage_gate)"'
      );
      expect(idle).toBeGreaterThan(SCRIPT.indexOf('take_run_lock "$me"'));
    });
  });

  describe('the run', () => {
    // claude is a script that keeps its arguments and the state file it saw, then prints the result;
    // cdwr is a node script that answers for the ids it is not told to fail
    const triage = (
      result: string,
      outcome = 'ok',
      state?: object,
      // a shell line the session runs before it answers
      during = '',
      fetch: {
        ids?: string;
        fail?: string[];
        // what the command says an issue failed with, by id; 404 otherwise
        errors?: Record<string, string>;
        // the status Sentry reads for an issue, by id; none otherwise
        statuses?: Record<string, string>;
        crash?: boolean;
        usage?: boolean;
        hang?: boolean;
        // the usage hold waits: nothing is taken
        held?: boolean;
      } = {}
    ) => {
      if (state) {
        writeFileSync(join(home, 'sentry-triage.json'), JSON.stringify(state));
      }
      writeFileSync(join(home, 'result.json'), result);
      mkdirSync(join(home, 'tools/cdwr/bin'), { recursive: true });
      writeFileSync(
        join(home, 'tools/cdwr/bin/cdwr.mjs'),
        [
          "import { writeFileSync } from 'node:fs';",
          'const a = process.argv;',
          'const val = (f) => a[a.indexOf(f) + 1];',
          `writeFileSync("${home}/fetch-env", [process.env.PLATFORM_SENTRY_AUTH_TOKEN, process.env.PLATFORM_SENTRY_ORG, a.slice(2).join(' ')].join('|'));`,
          `if (${fetch.hang === true}) setTimeout(() => {}, 60000);`,
          `if (${fetch.usage === true}) { console.log(JSON.stringify({ ok: false, error: { message: 'PLATFORM_SENTRY_AUTH_TOKEN not set' } })); process.exit(2); }`,
          `if (${fetch.crash === true}) { console.error('token tok leaked'); process.exit(1); }`,
          `const errors = ${JSON.stringify(fetch.errors ?? {})};`,
          `const fail = ${JSON.stringify(fetch.fail ?? [])};`,
          `const statuses = ${JSON.stringify(fetch.statuses ?? {})};`,
          "const ids = val('--ids').split(',');",
          'const issues = Object.fromEntries(ids.map((id) => [id, fail.includes(id) ? { ok: false, error: errors[id] ?? "Sentry answered 404" } : statuses[id] ? { ok: true, issue: { status: statuses[id] } } : { ok: true }]));',
          "writeFileSync(val('--out'), JSON.stringify({ issues }));",
          "console.log(JSON.stringify({ ok: true, command: 'agent sentry-issues', result: { written: val('--out'), ok: ids.filter((id) => !fail.includes(id)), failed: fail.filter((id) => ids.includes(id)) } }));"
        ].join('\n')
      );
      writeFileSync(
        join(home, 'claude'),
        [
          '#!/bin/sh',
          `printf '%s\\n' "$@" > "${home}/args"`,
          `cp "${home}/sentry-triage.json" "${home}/seen"`,
          during,
          `cat "${home}/result.json"`
        ].join('\n')
      );
      chmodSync(join(home, 'claude'), 0o755);
      spawnSync(
        'zsh',
        [
          '-c',
          [
            'set -euo pipefail',
            `HOME_DIR="${home}" REPO="${home}" LOGS="${home}" TRIAGE_BUDGET_USD=2 L=mcp__linear AGENT_QUEUE_TRIAGE_FETCH_DEADLINE=1`,
            'PLATFORM_SENTRY_AUTH_TOKEN=tok PLATFORM_SENTRY_ORG=cdwr',
            `claude_env=(env) claude_launch=("${home}/claude") LINEAR_MCP_ARGS=()`,
            'linear_ok() { return 0; }',
            'to_main() { :; }',
            fetch.held === true
              ? 'usage_hold() { USAGE_HOLD_NEW=true USAGE_HOLD_REASON="background held: test"; return 0; }'
              : 'usage_hold() { USAGE_HOLD_NEW=false; return 1; }',
            `note() { print -r -- "note $*" >> "${home}/out"; }`,
            `record() { print -r -- "record $*" >> "${home}/out"; }`,
            `notice() { print -r -- "notice $*" >> "${home}/out"; }`,
            `run_outcome() { outcome=${outcome}; spent=""; }`,
            fn('triage_save'),
            fn('triage_unstamp'),
            fn('triage_fetch'),
            fn('triage_miss'),
            fn('triage_run'),
            `triage_run ${fetch.ids ?? 'CMS-2,CMS-3'}`
          ].join('\n')
        ],
        { encoding: 'utf8' }
      );
      return existsSync(join(home, 'out')) ? read('out') : '';
    };
    const state = (): Record<
      string,
      {
        at: string;
        verdict: string;
        ticket?: string;
        attempts?: number;
        note?: string;
        prev?: { at: string; verdict: string; ticket?: string };
      }
    > => JSON.parse(read('sentry-triage.json'));

    it('takes nothing while the usage hold waits', () => {
      const out = triage(
        JSON.stringify({ result: 'nothing' }),
        'ok',
        undefined,
        '',
        { held: true }
      );
      expect(out).toBe('note triage: background held: test\n');
      expect(existsSync(join(home, 'triage-ran-at'))).toBe(false);
      expect(existsSync(join(home, 'sentry-triage.json'))).toBe(false);
      expect(existsSync(join(home, 'args'))).toBe(false);
    });

    it('stamps the hour and each issue as tried before the launch', () => {
      triage(JSON.stringify({ result: 'nothing' }));
      expect(read('triage-ran-at').trim()).toMatch(/^\d+$/);
      const seen = JSON.parse(read('seen'));
      expect(Object.keys(seen)).toEqual(['CMS-2', 'CMS-3']);
      expect(seen['CMS-2']).toMatchObject({ verdict: 'tried', attempts: 1 });
      expect(read('args')).toContain(
        `/triage-sentry keys=CMS-2,CMS-3 file=${home}/triage-in/issues.json\n`
      );
    });

    it('reads Sentry before the launch, with the credentials on that command only', () => {
      triage(JSON.stringify({ result: 'nothing' }));
      expect(read('fetch-env')).toBe(
        'tok|cdwr|agent sentry-issues --ids CMS-2,CMS-3 --out ' +
          `${home}/triage-in/issues.json --json`
      );
      expect(read('args')).not.toMatch(/\btok\b/);
    });

    it('counts one more attempt for each issue it is given, a legacy tried as one already made', () => {
      triage(JSON.stringify({ result: 'nothing' }), 'ok', {
        'CMS-2': { at: iso(90), verdict: 'retry', attempts: 1 },
        'CMS-3': { at: iso(90), verdict: 'tried' }
      });
      const seen = JSON.parse(read('seen'));
      expect(seen['CMS-2'].attempts).toBe(2);
      expect(seen['CMS-3'].attempts).toBe(2);
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'retry',
        attempts: 2
      });
    });

    it('starts the attempts again for an issue back after a final verdict', () => {
      triage(JSON.stringify({ result: 'nothing' }), 'ok', {
        'CMS-2': { at: iso(90), verdict: 'bug', ticket: 'COD-9', attempts: 2 },
        'CMS-3': { at: iso(90), verdict: 'resolved', status: 'resolved' }
      });
      const seen = JSON.parse(read('seen'));
      expect(seen['CMS-2']).toMatchObject({
        at: expect.any(String),
        verdict: 'tried',
        attempts: 1
      });
      expect(seen['CMS-3'].attempts).toBe(1);
    });

    it('keeps the old entry as prev when an issue is back after a final verdict, and carries it on the next stamp', () => {
      const old = { at: iso(90), verdict: 'bug', ticket: 'COD-9' };
      triage(JSON.stringify({ result: 'nothing' }), 'ok', {
        'CMS-2': old,
        'CMS-3': {
          at: iso(90),
          verdict: 'retry',
          attempts: 1,
          prev: { at: iso(900), verdict: 'noise', ticket: 'COD-8' }
        }
      });
      const seen = JSON.parse(read('seen'));
      expect(seen['CMS-2']).toEqual({
        at: expect.any(String),
        verdict: 'tried',
        attempts: 1,
        prev: old,
        back: true
      });
      expect(seen['CMS-3'].attempts).toBe(2);
      expect(seen['CMS-3']).not.toHaveProperty('back');
      expect(seen['CMS-3'].prev).toMatchObject({ ticket: 'COD-8' });
    });

    it('restores the old entry when the attempt is given back, and keeps prev on a later retry', () => {
      const old = { at: iso(90), verdict: 'bug', ticket: 'COD-9' };
      triage(JSON.stringify({ result: '' }), 'ok', { 'CMS-2': old }, '', {
        crash: true,
        ids: 'CMS-2'
      });
      expect(state()).toEqual({ 'CMS-2': old });

      triage(JSON.stringify({ result: '' }), 'limited', { 'CMS-2': old }, '', {
        ids: 'CMS-2'
      });
      expect(state()).toEqual({ 'CMS-2': old });
    });

    it('keeps the old ticket on an issue that reads resolved in Sentry', () => {
      triage(
        JSON.stringify({ result: '' }),
        'ok',
        {
          'CMS-2': { at: iso(90), verdict: 'bug', ticket: 'COD-9' }
        },
        '',
        { ids: 'CMS-2', statuses: { 'CMS-2': 'resolved' } }
      );
      expect(state()['CMS-2']).toEqual({
        at: expect.any(String),
        verdict: 'resolved',
        status: 'resolved',
        ticket: 'COD-9',
        back: true
      });
    });

    it('stores a dismissed line as a final verdict with its ticket', () => {
      triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 dismissed COD-9' }),
        'ok',
        {},
        '',
        { ids: 'CMS-2' }
      );
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'dismissed',
        ticket: 'COD-9'
      });
    });

    it('keeps back through a desk retry, so the gate holds the regression it wrote', () => {
      const old = { at: iso(60), verdict: 'bug', ticket: 'COD-9' };
      triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
        'ok',
        {
          'CMS-2': {
            verdict: 'retry',
            attempts: 0,
            desk: true,
            at: iso(5),
            prev: old,
            back: true
          }
        },
        '',
        { ids: 'CMS-2' }
      );
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'bug',
        ticket: 'COD-930',
        back: true
      });
      expect(state()['CMS-2']).not.toHaveProperty('prev');
      expect(
        gate({
          'sentry-lasting.json': JSON.stringify({
            at: iso(10),
            issues: {
              'CMS-2': {
                reason: 'regressed',
                firstSeen: iso(9999),
                lastSeen: iso(1)
              }
            }
          })
        })
      ).toBe('none new');
    });

    it('drops prev when the session gives a verdict', () => {
      triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
        'ok',
        { 'CMS-2': { at: iso(90), verdict: 'bug', ticket: 'COD-9' } },
        '',
        { ids: 'CMS-2' }
      );
      expect(JSON.parse(read('seen'))['CMS-2'].prev).toMatchObject({
        ticket: 'COD-9'
      });
      expect(state()['CMS-2']).toEqual({
        at: expect.any(String),
        verdict: 'bug',
        attempts: 1,
        ticket: 'COD-930',
        back: true
      });
    });

    it('gives up on the third attempt without a verdict, with one notice', () => {
      const out = triage(JSON.stringify({ result: 'nothing' }), 'ok', {
        'CMS-2': { at: iso(90), verdict: 'retry', attempts: 2 }
      });
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'gave-up',
        attempts: 3,
        note: expect.stringContaining('no verdict')
      });
      expect(state()['CMS-3']).toMatchObject({
        verdict: 'retry',
        attempts: 1
      });
      expect(out.match(/^notice /gm)).toHaveLength(1);
      expect(out).toMatch(
        /^notice action triage Sentry triage gave up on CMS-2 after 3 attempts: the session gave no verdict/m
      );
      expect(out).toMatch(/^record warn {2}triage: gave up on CMS-2/m);
    });

    it('keeps a verdict from the third attempt, with no gave-up', () => {
      const out = triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
        'ok',
        { 'CMS-2': { at: iso(90), verdict: 'retry', attempts: 2 } }
      );
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'bug',
        ticket: 'COD-930',
        attempts: 3
      });
      expect(out).not.toContain('gave up');
    });

    it('does not give an issue it could not read to the session, and counts the attempt', () => {
      const out = triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
        'ok',
        undefined,
        '',
        { fail: ['CMS-3'] }
      );
      expect(read('args')).toContain(
        `/triage-sentry keys=CMS-2 file=${home}/triage-in/issues.json\n`
      );
      expect(Object.keys(JSON.parse(read('seen')))).toEqual(['CMS-2', 'CMS-3']);
      expect(state()['CMS-3']).toMatchObject({
        verdict: 'retry',
        attempts: 1
      });
      expect(state()['CMS-2'].verdict).toBe('bug');
      expect(out).not.toContain('notice action');
    });

    it('gives up on an issue it could not read three times, naming the status', () => {
      const out = triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
        'ok',
        { 'CMS-3': { at: iso(90), verdict: 'retry', attempts: 2 } },
        '',
        { fail: ['CMS-3'] }
      );
      expect(state()['CMS-3']).toMatchObject({
        verdict: 'gave-up',
        note: 'Sentry answered 404'
      });
      expect(out).toMatch(
        /^notice action triage Sentry triage gave up on CMS-3 after 3 attempts: Sentry answered 404$/m
      );
    });

    it('launches nothing when no issue could be read', () => {
      const out = triage(JSON.stringify({ result: '' }), 'ok', undefined, '', {
        fail: ['CMS-2', 'CMS-3']
      });
      expect(existsSync(join(home, 'args'))).toBe(false);
      expect(Object.values(state()).map((e) => e.verdict)).toEqual([
        'retry',
        'retry'
      ]);
      expect(existsSync(join(home, 'triage-ran-at'))).toBe(true);
      expect(out).toMatch(/^record warn {2}triage: nothing read from Sentry/m);
    });

    it('charges only the issue that answered 404 when the rest were read', () => {
      triage(JSON.stringify({ result: 'nothing' }), 'ok', undefined, '', {
        fail: ['CMS-3']
      });
      expect(state()['CMS-3']).toMatchObject({ verdict: 'retry', attempts: 1 });
    });

    describe('an issue Sentry already reads as resolved', () => {
      it.each(['resolved', 'ignored'])(
        'records one that reads %s with no attempt and leaves it out of the session',
        (status) => {
          const out = triage(
            JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
            'ok',
            {
              'CMS-3': {
                at: iso(90),
                verdict: 'tried',
                attempts: 1,
                desk: true
              }
            },
            '',
            { statuses: { 'CMS-2': 'unresolved', 'CMS-3': status } }
          );
          expect(read('args')).toContain(
            `/triage-sentry keys=CMS-2 file=${home}/triage-in/issues.json\n`
          );
          expect(state()['CMS-3']).toEqual({
            at: expect.any(String),
            verdict: 'resolved',
            status
          });
          expect(state()['CMS-2']).toMatchObject({
            verdict: 'bug',
            ticket: 'COD-930'
          });
          expect(out).toContain(
            `note triage: CMS-3 skipped, ${status} in Sentry\n`
          );
          expect(out.match(/^record /gm)).toHaveLength(1);
          expect(out).toMatch(
            /^record triaged {2}triage: CMS-2 bug COD-930; skipped, closed in Sentry: CMS-3$/m
          );
          expect(out.match(/^notice /gm)).toHaveLength(1);
          expect(out).toMatch(
            /^notice info triage Sentry triage: CMS-2 bug COD-930\. Skipped, closed in Sentry: CMS-3$/m
          );
        }
      );

      it('starts no session and gives back the hour when every issue is resolved', () => {
        const out = triage(
          JSON.stringify({ result: '' }),
          'ok',
          undefined,
          '',
          {
            statuses: { 'CMS-2': 'resolved', 'CMS-3': 'ignored' }
          }
        );
        expect(existsSync(join(home, 'args'))).toBe(false);
        expect(existsSync(join(home, 'triage-ran-at'))).toBe(false);
        expect(Object.values(state()).map((e) => e.verdict)).toEqual([
          'resolved',
          'resolved'
        ]);
        expect(out).toMatch(
          /^record triaged {2}triage: skipped, closed in Sentry: CMS-2,CMS-3$/m
        );
        expect(out).not.toContain('notice');
        expect(out).not.toContain('warn');
      });

      it('keeps the hour when another issue of the run was charged an attempt', () => {
        triage(JSON.stringify({ result: '' }), 'ok', undefined, '', {
          fail: ['CMS-2'],
          statuses: { 'CMS-3': 'resolved' }
        });
        expect(existsSync(join(home, 'args'))).toBe(false);
        expect(existsSync(join(home, 'triage-ran-at'))).toBe(true);
        expect(state()['CMS-2']).toMatchObject({
          verdict: 'retry',
          attempts: 1
        });
        expect(state()['CMS-3']).toMatchObject({ verdict: 'resolved' });
      });

      it('gives every other status to the session as before', () => {
        triage(JSON.stringify({ result: 'nothing' }), 'ok', undefined, '', {
          statuses: { 'CMS-2': 'unresolved', 'CMS-3': 'reprocessing' }
        });
        expect(read('args')).toContain(
          `/triage-sentry keys=CMS-2,CMS-3 file=${home}/triage-in/issues.json\n`
        );
      });
    });

    describe('when Sentry could not be read at all', () => {
      const notices = (out: string) => out.match(/^notice /gm) ?? [];
      const cases: Array<[string, Parameters<typeof triage>[4], string]> = [
        [
          'a 401 for every id',
          {
            errors: {
              'CMS-2': 'Sentry answered 401',
              'CMS-3': 'Sentry answered 401'
            },
            fail: ['CMS-2', 'CMS-3']
          },
          'Sentry answered 401'
        ],
        [
          'a 503 for every id',
          {
            errors: {
              'CMS-2': 'Sentry answered 503',
              'CMS-3': 'Sentry answered 503'
            },
            fail: ['CMS-2', 'CMS-3']
          },
          'Sentry answered 503'
        ],
        [
          'a network error',
          {
            errors: {
              'CMS-2': 'Sentry could not be read',
              'CMS-3': 'Sentry could not be read'
            },
            fail: ['CMS-2', 'CMS-3']
          },
          'Sentry could not be read'
        ],
        [
          'a command that crashed',
          { crash: true },
          'the Sentry read command failed (rc 1)'
        ],
        [
          'a usage error',
          { usage: true },
          'PLATFORM_SENTRY_AUTH_TOKEN not set'
        ],
        ['a command that timed out', { hang: true }, 'timed out after 1s']
      ];

      it.each(cases)(
        'charges no attempt after %s, and says so once',
        (_n, fetch, reason) => {
          const out = triage(
            JSON.stringify({ result: '' }),
            'ok',
            {
              'CMS-2': { at: iso(90), verdict: 'retry', attempts: 2 }
            },
            '',
            fetch
          );
          expect(existsSync(join(home, 'args'))).toBe(false);
          // A retry goes back to what it was, a new issue is forgotten
          expect(state()).toEqual({
            'CMS-2': { at: expect.any(String), verdict: 'retry', attempts: 2 }
          });
          // The hour stays stamped
          expect(existsSync(join(home, 'triage-ran-at'))).toBe(true);
          expect(out).toMatch(
            new RegExp(
              `^record warn {2}triage: could not read Sentry for CMS-2,CMS-3: ${reason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
              'm'
            )
          );
          expect(notices(out)).toHaveLength(1);
          expect(out).toContain(
            `notice action triage Sentry triage could not read Sentry: ${reason}`
          );
          expect(out).not.toContain('tok');
          expect(read('triage-fetch-failed').trim()).toBe(reason);
        }
      );

      it('sends no second notice for the same failure, and clears the stamp after a read', () => {
        const fetch = { crash: true };
        triage(JSON.stringify({ result: '' }), 'ok', undefined, '', fetch);
        rmSync(join(home, 'out'));
        const again = triage(
          JSON.stringify({ result: '' }),
          'ok',
          undefined,
          '',
          fetch
        );
        expect(notices(again)).toHaveLength(0);
        expect(again).toMatch(/^record warn {2}triage: could not read Sentry/m);
        expect(existsSync(join(home, 'triage-fetch-failed'))).toBe(true);
        // A different reason is news
        rmSync(join(home, 'out'));
        const other = triage(
          JSON.stringify({ result: '' }),
          'ok',
          undefined,
          '',
          { usage: true }
        );
        expect(notices(other)).toHaveLength(1);
        triage(JSON.stringify({ result: 'nothing' }));
        expect(existsSync(join(home, 'triage-fetch-failed'))).toBe(false);
      });

      it('charges the attempt when the ids failed one by one, a 404 among them', () => {
        triage(JSON.stringify({ result: '' }), 'ok', undefined, '', {
          fail: ['CMS-2', 'CMS-3'],
          errors: { 'CMS-2': 'Sentry answered 503' }
        });
        expect(
          Object.values(state()).map((e) => [e.verdict, e.attempts])
        ).toEqual([
          ['retry', 1],
          ['retry', 1]
        ]);
        expect(existsSync(join(home, 'triage-fetch-failed'))).toBe(false);
      });
    });

    it('reads a verdict and ticket per issue it was given, nothing else', () => {
      const out = triage(
        JSON.stringify({
          result: [
            'Both read.',
            '  TRIAGED CMS-2 transient COD-930',
            'TRIAGED CMS-9 bug COD-931',
            'TRIAGED CMS-2 bug COD-932'
          ].join('\n')
        })
      );
      const next = state();
      expect(next['CMS-2']).toMatchObject({
        verdict: 'transient',
        ticket: 'COD-930'
      });
      expect(next['CMS-2'].at).toEqual(expect.any(String));
      // Given but without a line: back for another attempt
      expect(next['CMS-3']).toMatchObject({ verdict: 'retry', attempts: 1 });
      expect(next['CMS-9']).toBeUndefined();
      expect(out).toContain(
        'record triaged  triage: CMS-2 transient COD-930; untriaged CMS-3'
      );
      expect(out).toContain(
        'notice info triage Sentry triage: CMS-2 transient COD-930. Not triaged: CMS-3'
      );
    });

    it('counts a verdict it could not write as untriaged, and says so', () => {
      const out = triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
        'ok',
        undefined,
        `printf '{' > "${home}/sentry-triage.json"`
      );
      expect(out).toMatch(
        /^record warn {2}triage: CMS-2 bug COD-930 not written to sentry-triage.json$/m
      );
      expect(out).toMatch(
        /^record warn {2}triage: no verdict for CMS-2,CMS-3/m
      );
      expect(out).not.toContain('notice ');
    });

    it('records a warn when no issue has a verdict', () => {
      const out = triage(JSON.stringify({ result: 'nothing' }));
      expect(out).toMatch(
        /^record warn {2}triage: no verdict for CMS-2,CMS-3/m
      );
      expect(out).not.toContain('notice ');
    });

    it('gives the stamps back on a session limit, keeping earlier verdicts', () => {
      triage(JSON.stringify({ result: '' }), 'limited', {
        'CMS-1': { at: iso(90), verdict: 'bug', ticket: 'COD-9' }
      });
      expect(existsSync(join(home, 'triage-ran-at'))).toBe(false);
      expect(state()).toEqual({
        'CMS-1': { at: expect.any(String), verdict: 'bug', ticket: 'COD-9' }
      });
    });

    it('takes the attempts back on a session limit, to what they were before the run', () => {
      triage(JSON.stringify({ result: '' }), 'limited', {
        'CMS-2': { at: iso(90), verdict: 'retry', attempts: 2 },
        'CMS-3': { at: iso(90), verdict: 'tried' }
      });
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'retry',
        attempts: 2
      });
      // A legacy tried is a retry that has made its one attempt
      expect(state()['CMS-3']).toMatchObject({
        verdict: 'retry',
        attempts: 1
      });
    });

    it('takes the attempts back on a limit for the issues that could not be read too', () => {
      triage(
        JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' }),
        'limited',
        {
          'CMS-3': { at: iso(90), verdict: 'retry', attempts: 2 },
          'CMS-4': { at: iso(90), verdict: 'retry', attempts: 1 }
        },
        '',
        { ids: 'CMS-2,CMS-3,CMS-4', fail: ['CMS-3', 'CMS-4'] }
      );
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'bug',
        ticket: 'COD-930'
      });
      expect(state()['CMS-3']).toMatchObject({ verdict: 'retry', attempts: 2 });
      expect(state()['CMS-4']).toMatchObject({ verdict: 'retry', attempts: 1 });
    });

    it('sends the issues back for another attempt after a failure or a cap', () => {
      for (const outcome of ['failed', 'cap']) {
        triage(JSON.stringify({ result: '' }), outcome, {});
        expect(
          Object.values(state()).map((e) => [e.verdict, e.attempts])
        ).toEqual([
          ['retry', 1],
          ['retry', 1]
        ]);
        expect(existsSync(join(home, 'triage-ran-at'))).toBe(true);
      }
    });

    it('keeps the verdicts a stopped run printed, and gives back only the rest on a limit', () => {
      const result = JSON.stringify({ result: 'TRIAGED CMS-2 bug COD-930' });
      const out = triage(result, 'failed');
      expect(state()['CMS-2']).toMatchObject({
        verdict: 'bug',
        ticket: 'COD-930'
      });
      expect(state()['CMS-3']).toMatchObject({ verdict: 'retry' });
      expect(out).not.toMatch(/^(record|notice) /m);

      rmSync(join(home, 'sentry-triage.json'));
      triage(result, 'limited');
      expect(Object.keys(state())).toEqual(['CMS-2']);
      expect(state()['CMS-2'].verdict).toBe('bug');
    });
  });

  describe('the claude call', () => {
    const run = fn('triage_run');
    const allowed = run.slice(
      run.indexOf('--allowedTools'),
      run.indexOf(') > "$result"')
    );

    it('has no Bash, no writes and no raw Sentry server', () => {
      expect(run).toContain('--tools "Read,Grep,Glob,Skill" \\');
      expect(allowed).not.toContain('Bash(');
      expect(allowed).not.toMatch(/"(?:Write|Edit)\(/);
      expect(run).toContain('--disallowedTools mcp__linear mcp__sentry ');
      expect(run).toContain('"Read(//proc/**)" "Read(//**/tools/cdwr/.env)"');
    });

    it('files and comments on Linear, with no label tool', () => {
      for (const tool of [
        'ListIssues',
        'RetrieveEntities',
        'UpdateIssue',
        'CreateIssue',
        'PostComment',
        'EditComment'
      ]) {
        expect(allowed).toContain(`"$L"__${tool}`);
      }
      expect(allowed).not.toMatch(/IssueLabel(?!s)/);
    });

    it('has no Sentry tool, the connector denied, and no credentials', () => {
      expect(allowed).not.toMatch(/Sentry|\$S\b|sentry/);
      expect(run).not.toMatch(/\bS=mcp__/);
      expect(run).toContain('mcp__sentry mcp__claude_ai_Sentry ');
      expect(run).not.toContain('PLATFORM_SENTRY');
      expect(fn('triage_fetch')).toContain('PLATFORM_SENTRY_AUTH_TOKEN="${');
    });

    it('denies the secret paths', () => {
      const denied = run.slice(
        run.indexOf('--disallowedTools'),
        run.indexOf('--tools')
      );
      for (const rule of [
        '"Read(**/.env*)"',
        '"Read(//**/.cdwr/*.*)"',
        '"Read(//**/.claude.json)"',
        '"Read(//run/agent/**)"',
        '"Read(/$HOME_DIR/linear.token*)"'
      ]) {
        expect(denied).toContain(rule);
      }
    });
  });

  it('takes the idle tick after a requested review and before the suggestion', () => {
    expect(TRIAGE.match(/^triage_run\(\) \{$/gm)).toHaveLength(1);
    expect(SCRIPT.match(/\btriage_run\b/g)).toHaveLength(1);
    const idle = SCRIPT.slice(SCRIPT.indexOf('if [[ -z "$ready" ]]; then'));
    const due = idle.indexOf(
      'if [[ "$triage" == due* ]]; then triage_run "${triage#due }"; exit 0; fi'
    );
    expect(due).toBeGreaterThan(
      idle.indexOf(
        'if [[ -e "$HOME_DIR/review-requested" ]]; then review_run; exit 0; fi'
      )
    );
    expect(due).toBeGreaterThan(
      idle.indexOf('limit_at="$(limit_held)"; then note')
    );
    expect(due).toBeLessThan(idle.indexOf('case "$gate" in'));
  });

  it('reports the gate on --check, idle or not', () => {
    expect(
      SCRIPT.match(/print -r -- "triage: \$\(triage_gate\)"/g)
    ).toHaveLength(2);
  });
});
