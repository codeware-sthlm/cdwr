import { describe, expect, it } from 'vitest';

import type { FlowSegmentRow, FlowWaitRow, SessionRow } from '../../supabase';

import {
  type FlowInput,
  flowFindings,
  flowSummary,
  flowView,
  median,
  nightBands,
  p90,
  phaseHours,
  sessionLanes,
  stayTable,
  stockholmHour,
  sum,
  timelineRows,
  waitReasons,
  weeklyTrend
} from './flow';

// A Wednesday, 11:00 in Stockholm (CET)
const NOW = new Date('2026-12-09T10:00:00Z');
const H = 36e5;

/** An ISO time `h` hours before `now` */
const ago = (h: number, now = NOW) =>
  new Date(now.getTime() - h * H).toISOString();

const seg = (
  ticket: string,
  phase: FlowSegmentRow['phase'],
  from: number,
  to: number | null
): FlowSegmentRow => ({
  ticket,
  phase,
  started_at: ago(from),
  ended_at: to === null ? null : ago(to),
  actor: 'agent'
});

const wait = (
  ticket: string,
  reason: FlowWaitRow['reason'],
  from: number,
  to: number | null = null
): FlowWaitRow => ({
  ticket,
  reason,
  started_at: ago(from),
  ended_at: to === null ? null : ago(to),
  comment: null
});

const session = (
  kind: 'implement' | 'attended',
  from: number | null,
  to: number,
  over: Partial<SessionRow> = {}
): SessionRow => ({
  id: `${kind}-${from}-${to}`,
  host: kind === 'implement' ? 'nuc' : 'mac',
  kind,
  last_seen: ago(to),
  state: null,
  detail: null,
  ticket: null,
  started_at: from === null ? null : ago(from),
  ...over
});

/** A ticket that reached Done `doneAgo` hours ago after `lead` hours: one queued hour, then working */
const finished = (
  ticket: string,
  doneAgo: number,
  lead: number
): FlowSegmentRow[] => [
  seg(ticket, 'queued', doneAgo + lead, doneAgo + lead - 1),
  seg(ticket, 'working', doneAgo + lead - 1, doneAgo),
  seg(ticket, 'done', doneAgo, null)
];

const input = (over: Partial<FlowInput> = {}): FlowInput => ({
  segments: [],
  waits: [],
  sessions: [],
  ...over
});

const iso = (s: string) => Date.parse(s);

describe('median and p90', () => {
  it.each([
    [[], null, null],
    [[4], 4, 4],
    [[3, 1, 2], 2, 3],
    [[4, 1, 3, 2], 2.5, 4],
    [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5.5, 9]
  ])('%j → median %j, p90 %j', (values, mid, slow) => {
    expect(median(values)).toBe(mid);
    expect(p90(values)).toBe(slow);
  });
});

describe('flowSummary', () => {
  const segments = [
    // Done 9 h ago, ready 30 h ago: lead 21 h, picked up after 2 h
    seg('COD-1', 'queued', 30, 28),
    seg('COD-1', 'working', 28, 20),
    seg('COD-1', 'review', 20, 10),
    seg('COD-1', 'merging', 10, 9),
    seg('COD-1', 'done', 9, null),
    // An approved plan counts as ready: lead 20 h, picked up after 10 h
    seg('COD-2', 'planned', 50, 40),
    seg('COD-2', 'working', 40, 30),
    seg('COD-2', 'done', 30, null),
    // Still working, not done
    seg('COD-3', 'working', 20, null),
    // Done long before the window
    ...finished('COD-4', 400, 5)
  ];

  it('counts the tickets that reached Done in the window and their median lead time', () => {
    const s = flowSummary(input({ segments }), NOW);
    expect(s.done).toBe(2);
    expect(s.leadMs).toBe(20.5 * H);
  });

  it('times the pickups that happened in the window', () => {
    expect(flowSummary(input({ segments }), NOW).pickupMs).toBe(6 * H);
  });

  it('times a queued stay followed by a planned one as one pickup, from the planned stay', () => {
    const s = flowSummary(
      input({
        segments: [
          seg('COD-5', 'queued', 20, 19),
          seg('COD-5', 'planned', 19, 17),
          seg('COD-5', 'working', 17, null)
        ]
      }),
      NOW
    );
    expect(s.pickupMs).toBe(2 * H);
  });

  it('leaves a pickup before the window out', () => {
    expect(
      flowSummary(input({ segments: finished('COD-9', 400, 5) }), NOW).pickupMs
    ).toBeNull();
  });

  it('starts a ticket without a ready segment at its earliest one', () => {
    const s = flowSummary(
      input({
        segments: [
          seg('COD-5', 'working', 12, 11),
          seg('COD-5', 'done', 11, null)
        ]
      }),
      NOW
    );
    expect(s.leadMs).toBe(1 * H);
  });

  it('counts a ticket once when it reached Done twice', () => {
    const s = flowSummary(
      input({
        segments: [...finished('COD-6', 20, 5), seg('COD-6', 'done', 10, null)]
      }),
      NOW
    );
    expect(s.done).toBe(1);
    expect(s.leadMs).toBe(5 * H);
  });

  it('has nothing without segments', () => {
    expect(flowSummary(input(), NOW)).toEqual({
      done: 0,
      leadMs: null,
      pickupMs: null,
      busy: 0,
      attended: 0
    });
  });

  it('measures the NUC busy as the merged implement sessions clipped to the window', () => {
    const sessions = [
      session('implement', 10, 6),
      session('implement', 8, 5),
      // Starts before the window, 2 h of it inside
      session('implement', 170, 166),
      // Attended and unstarted sessions do not count
      session('attended', 100, 50),
      session('implement', null, 3)
    ];
    expect(flowSummary(input({ sessions }), NOW).busy).toBeCloseTo(7 / 168, 10);
  });
});

describe('closed and left stays', () => {
  const ended = (phase: 'closed' | 'left') => [
    seg('COD-7', 'queued', 30, 20),
    seg('COD-7', 'working', 20, 10),
    seg('COD-7', phase, 10, null)
  ];

  it.each(['closed', 'left'] as const)(
    'a %s ticket is no done ticket, no bar and no stay',
    (phase) => {
      const segments = ended(phase);
      expect(flowSummary(input({ segments }), NOW).done).toBe(0);
      const row = timelineRows(segments, NOW)[0];
      expect(row.done).toBeNull();
      expect(row.bars.map((b) => b.group)).toEqual(['queued', 'working']);
      expect(row.bars.every((b) => !b.open)).toBe(true);
      expect(row.last).toBe(NOW.getTime() - 10 * H);
      const hours = phaseHours(segments, NOW);
      expect(hours.find((x) => x.group === 'working')?.hours).toBe(10);
      expect(sum(hours.map((x) => x.hours))).toBe(20);
      expect(stayTable(segments, NOW).reduce((n, s) => n + s.count, 0)).toBe(2);
    }
  );
});

describe('a reopened ticket', () => {
  it('counts its lead time from the ready stay after the earlier Done', () => {
    const segments = [
      ...finished('COD-8', 300, 20),
      seg('COD-8', 'queued', 12, 10),
      seg('COD-8', 'working', 10, 8),
      seg('COD-8', 'done', 8, null)
    ];
    // The first Done is out of the window, the second 4 h after ready
    const s = flowSummary(input({ segments }), NOW);
    expect(s.done).toBe(1);
    expect(s.leadMs).toBe(4 * H);
  });
});

describe('attended share', () => {
  it('merges overlapping attended sessions and clips them to the window', () => {
    const sessions = [
      session('attended', 20, 10),
      session('attended', 15, 5),
      session('implement', 100, 50)
    ];
    expect(flowSummary(input({ sessions }), NOW).attended).toBeCloseTo(
      15 / 168,
      10
    );
  });
});

describe('phaseHours', () => {
  const segments = [
    seg('COD-1', 'queued', 10, 8),
    seg('COD-1', 'planned', 8, 5),
    seg('COD-1', 'working', 5, null),
    // 8 h of it inside the window
    seg('COD-2', 'review', 200, 160),
    seg('COD-2', 'done', 160, null)
  ];

  it('sums each group inside the window, a planned ticket as queued, and leaves done out', () => {
    const rows = phaseHours(segments, NOW);
    expect(rows.map((r) => r.group)).toEqual([
      'queued',
      'working',
      'waiting',
      'review',
      'merging'
    ]);
    expect(rows.map((r) => r.hours)).toEqual([5, 5, 0, 8, 0]);
  });

  it('shares the total between the groups', () => {
    const rows = phaseHours(segments, NOW);
    expect(rows[0].share).toBeCloseTo(5 / 18, 10);
    expect(rows.reduce((a, r) => a + r.share, 0)).toBeCloseTo(1, 10);
  });

  it('has no share without time', () => {
    expect(
      phaseHours([], NOW).every((r) => r.hours === 0 && r.share === 0)
    ).toBe(true);
  });
});

describe('stayTable', () => {
  const working = Array.from({ length: 10 }, (_, i) =>
    seg(`COD-${i + 1}`, 'working', 20 + i + 1, 20)
  );

  it('takes the median and p90 of the stays that ended in the window', () => {
    const [, w] = stayTable(
      [
        ...working,
        // Open, so no stay yet
        seg('COD-20', 'working', 90, null),
        // Ended before the window
        seg('COD-21', 'working', 400, 300)
      ],
      NOW
    );
    expect(w).toEqual({
      group: 'working',
      count: 10,
      medianMs: 5.5 * H,
      p90Ms: 9 * H
    });
  });

  it('puts planned and needs-input stays with queued and waiting', () => {
    const rows = stayTable(
      [seg('COD-1', 'planned', 10, 8), seg('COD-1', 'needs-input', 8, 7)],
      NOW
    );
    expect(rows.map((r) => [r.group, r.count, r.medianMs])).toEqual([
      ['queued', 1, 2 * H],
      ['working', 0, null],
      ['waiting', 1, 1 * H],
      ['review', 0, null],
      ['merging', 0, null]
    ]);
  });
});

describe('waitReasons', () => {
  it('clips the hours to the window and sorts by them', () => {
    const rows = waitReasons(
      [
        wait('COD-1', 'plan', 10),
        wait('COD-2', 'plan', 4, 0),
        wait('COD-3', 'attended', 30, 10),
        // 8 h of its 20 inside the window
        wait('COD-4', 'rerun', 180, 160)
      ],
      NOW
    );
    expect(rows).toEqual([
      { reason: 'attended', hours: 20, count: 1, medianMs: 20 * H },
      { reason: 'plan', hours: 14, count: 2, medianMs: 7 * H },
      { reason: 'rerun', hours: 8, count: 1, medianMs: 20 * H }
    ]);
  });

  it('leaves out a wait that ended before the window and a reason without waits', () => {
    expect(waitReasons([wait('COD-1', 'plan', 300, 200)], NOW)).toEqual([]);
  });
});

describe('weeklyTrend', () => {
  it('lists five Monday-start Stockholm weeks, the current one last', () => {
    const weeks = weeklyTrend([], NOW);
    expect(weeks.map((w) => w.start)).toEqual([
      iso('2026-11-08T23:00:00Z'),
      iso('2026-11-15T23:00:00Z'),
      iso('2026-11-22T23:00:00Z'),
      iso('2026-11-29T23:00:00Z'),
      iso('2026-12-06T23:00:00Z')
    ]);
  });

  it('keeps Monday midnight across the October clock change', () => {
    const weeks = weeklyTrend([], new Date('2026-11-02T10:00:00Z'));
    expect(weeks.map((w) => w.start)).toEqual([
      iso('2026-10-04T22:00:00Z'),
      iso('2026-10-11T22:00:00Z'),
      iso('2026-10-18T22:00:00Z'),
      iso('2026-10-25T23:00:00Z'),
      iso('2026-11-01T23:00:00Z')
    ]);
  });

  it('counts the tickets done and their median lead time per week', () => {
    const segments = [
      // This week (since Monday 00:00 local): 10 h and 20 h
      ...finished('COD-1', 5, 10),
      ...finished('COD-2', 8, 20),
      // The week before
      ...finished('COD-3', 24 * 5, 4),
      // Sunday 23:30 local is still the week before
      ...finished('COD-4', 59.5, 3)
    ];
    const weeks = weeklyTrend(segments, NOW);
    expect(weeks.map((w) => w.done)).toEqual([0, 0, 0, 2, 2]);
    expect(weeks[4].leadMs).toBe(15 * H);
    expect(weeks[3].leadMs).toBe(3.5 * H);
    expect(weeks[0].leadMs).toBeNull();
  });
});

describe('timelineRows', () => {
  const segments = [
    seg('COD-1', 'queued', 300, 100),
    seg('COD-1', 'working', 100, 90),
    seg('COD-1', 'review', 90, 20),
    seg('COD-1', 'done', 20, null),
    seg('COD-2', 'working', 10, null),
    // Only done in the window
    seg('COD-3', 'done', 40, null),
    // Nothing in the window
    seg('COD-4', 'working', 300, 250),
    seg('COD-4', 'done', 250, null)
  ];

  it('lists the tickets of the window, the newest activity first', () => {
    expect(timelineRows(segments, NOW).map((r) => r.ticket)).toEqual([
      'COD-2',
      'COD-1',
      'COD-3'
    ]);
  });

  it('clips the bars to the window, maps phases to groups and marks what is still open', () => {
    const [open, finished] = timelineRows(segments, NOW);
    expect(open.bars).toEqual([
      {
        start: NOW.getTime() - 10 * H,
        end: NOW.getTime(),
        group: 'working',
        open: true
      }
    ]);
    expect(open.done).toBeNull();
    expect(
      finished.bars.map((b) => [b.group, (b.end - b.start) / H, b.open])
    ).toEqual([
      ['queued', 68, false],
      ['working', 10, false],
      ['review', 70, false]
    ]);
    expect(finished.done).toBe(NOW.getTime() - 20 * H);
  });

  it('keeps a done-only ticket with an end marker and no bars', () => {
    const row = timelineRows(segments, NOW).at(-1);
    expect(row).toMatchObject({
      ticket: 'COD-3',
      bars: [],
      done: NOW.getTime() - 40 * H
    });
  });
});

describe('sessionLanes', () => {
  it('splits NUC and attended sessions and clips them to the window', () => {
    const lanes = sessionLanes(
      [
        session('implement', 20, 10, { ticket: 'COD-1' }),
        session('implement', 175, 160),
        session('attended', 5, 1),
        session('implement', 400, 300),
        session('implement', null, 1)
      ],
      NOW
    );
    expect(lanes.nuc.map((l) => [l.start, l.end])).toEqual([
      [NOW.getTime() - 168 * H, NOW.getTime() - 160 * H],
      [NOW.getTime() - 20 * H, NOW.getTime() - 10 * H]
    ]);
    expect(lanes.nuc[1]).toMatchObject({ host: 'nuc', ticket: 'COD-1' });
    expect(lanes.attended).toHaveLength(1);
  });
});

describe('nightBands', () => {
  it('holds the nights 22:00 to 07:00 Stockholm time inside the window', () => {
    const bands = nightBands(NOW);
    expect(bands).toHaveLength(7);
    expect(bands[0]).toEqual({
      start: iso('2026-12-02T21:00:00Z'),
      end: iso('2026-12-03T06:00:00Z')
    });
    expect(bands.at(-1)).toEqual({
      start: iso('2026-12-08T21:00:00Z'),
      end: iso('2026-12-09T06:00:00Z')
    });
  });

  it('clips a night that is still going and the one the window starts in', () => {
    const bands = nightBands(new Date('2026-12-09T01:00:00Z'));
    expect(bands[0].start).toBe(iso('2026-12-02T01:00:00Z'));
    expect(bands[0].end).toBe(iso('2026-12-02T06:00:00Z'));
    expect(bands.at(-1)).toEqual({
      start: iso('2026-12-08T21:00:00Z'),
      end: iso('2026-12-09T01:00:00Z')
    });
  });

  it('follows summer time', () => {
    expect(nightBands(new Date('2026-07-08T10:00:00Z')).at(-1)).toEqual({
      start: iso('2026-07-07T20:00:00Z'),
      end: iso('2026-07-08T05:00:00Z')
    });
  });
});

describe('stockholmHour', () => {
  it.each([
    ['2026-12-09T05:59:00Z', 6],
    ['2026-12-09T06:00:00Z', 7],
    ['2026-12-09T20:59:00Z', 21],
    ['2026-12-09T21:00:00Z', 22],
    ['2026-07-08T04:59:00Z', 6],
    ['2026-07-08T05:00:00Z', 7]
  ])('%s is hour %i', (when, hour) => {
    expect(stockholmHour(iso(when))).toBe(hour);
  });
});

describe('flowFindings', () => {
  const rules = (i: FlowInput, now = NOW) =>
    flowFindings(i, now).map((f) => f.rule);

  describe('plans', () => {
    it('fires for open plan waits older than 2 h', () => {
      const [f] = flowFindings(
        input({
          waits: [
            wait('COD-2', 'plan', 3),
            wait('COD-1', 'plan', 5),
            wait('COD-3', 'plan', 1.9)
          ]
        }),
        NOW
      );
      expect(f).toMatchObject({
        rule: 'plans',
        title: '2 plans wait on you',
        tickets: ['COD-1', 'COD-2']
      });
    });

    it('says it in the singular for one', () => {
      expect(
        flowFindings(input({ waits: [wait('COD-1', 'plan', 3)] }), NOW)[0].title
      ).toBe('1 plan waits on you');
    });

    it.each([
      ['a plan under 2 h', [wait('COD-1', 'plan', 1.9)]],
      ['a closed plan wait', [wait('COD-1', 'plan', 5, 4)]],
      ['another reason', [wait('COD-1', 'question', 5)]]
    ])('does not fire for %s', (_n, waits) => {
      expect(rules(input({ waits }))).toEqual([]);
    });

    it.each([
      ['2026-12-09T05:59:00Z', false],
      // The wait's first daytime hour is yet to come
      ['2026-12-09T06:00:00Z', false],
      ['2026-12-09T09:00:00Z', true],
      ['2026-12-09T20:59:00Z', true],
      ['2026-12-09T21:00:00Z', false]
    ])('at %s fires: %s', (when, fires) => {
      const now = new Date(when);
      const waits = [wait('COD-1', 'plan', 5)].map((w) => ({
        ...w,
        started_at: ago(5, now)
      }));
      expect(rules(input({ waits }), now)).toEqual(fires ? ['plans'] : []);
    });
  });

  describe('attended', () => {
    it('fires for two open attended waits', () => {
      const [f] = flowFindings(
        input({
          waits: [wait('COD-1', 'attended', 5), wait('COD-2', 'attended', 1)]
        }),
        NOW
      );
      expect(f).toMatchObject({
        rule: 'attended',
        title: 'Start one attended session to clear 2 tickets',
        tickets: ['COD-1', 'COD-2']
      });
    });

    it.each([
      ['one open wait', [wait('COD-1', 'attended', 5)]],
      [
        'one open and one closed',
        [wait('COD-1', 'attended', 5), wait('COD-2', 'attended', 5, 4)]
      ]
    ])('does not fire for %s', (_n, waits) => {
      expect(rules(input({ waits }))).toEqual([]);
    });
  });

  describe('rerun', () => {
    const reruns = [
      wait('COD-1', 'rerun', 100, 98),
      wait('COD-2', 'rerun', 50, 49),
      wait('COD-3', 'rerun', 5, 3)
    ];

    it('fires for three reruns in a week and counts their hours', () => {
      const [f] = flowFindings(input({ waits: reruns }), NOW);
      expect(f).toMatchObject({
        rule: 'rerun',
        tickets: ['COD-1', 'COD-2', 'COD-3']
      });
      expect(f.why).toContain('5.0 h');
    });

    it('does not fire for two, or when one started more than 7 days ago', () => {
      expect(rules(input({ waits: reruns.slice(1) }))).toEqual([]);
      expect(
        rules(
          input({
            waits: [...reruns.slice(1), wait('COD-9', 'rerun', 200, 198)]
          })
        )
      ).toEqual([]);
    });
  });

  describe('plans across a night', () => {
    // Tuesday 21:30 Stockholm time is 20:30Z
    const since = '2026-12-08T20:30:00Z';
    const open = (now: string) =>
      rules(
        input({
          waits: [
            { ...wait('COD-1', 'plan', 1), started_at: since, ended_at: null }
          ]
        }),
        new Date(now)
      );

    it('counts the daytime hours only, so a night does not make a plan late', () => {
      // 30 min of Tuesday evening and 1 h 30 min of Wednesday morning: 2 h
      expect(open('2026-12-09T07:30:00Z')).toEqual([]);
    });

    it('fires once the daytime hours pass 2', () => {
      expect(open('2026-12-09T07:31:00Z')).toEqual(['plans']);
    });
  });

  describe('slower', () => {
    const month = [
      ...finished('COD-10', 200, 2),
      ...finished('COD-11', 300, 2),
      ...finished('COD-12', 400, 2)
    ];

    it('fires when the week is over 1.5 times the month and 1 h more, naming the group that grew most', () => {
      const [f] = flowFindings(
        input({
          segments: [
            ...month,
            ...finished('COD-1', 10, 10),
            ...finished('COD-2', 20, 10)
          ]
        }),
        NOW
      );
      expect(f).toMatchObject({
        rule: 'slower',
        tickets: ['COD-1', 'COD-2']
      });
      expect(f.fix).toContain('working');
      expect(f.why).toContain('10.0 h');
    });

    it('does not fire below 1.5 times the month', () => {
      expect(
        rules(
          input({
            segments: [
              ...month,
              ...finished('COD-1', 10, 2.5),
              ...finished('COD-2', 20, 2.5)
            ]
          })
        )
      ).toEqual([]);
    });

    it('does not fire when the difference is under an hour', () => {
      const small = [
        ...finished('COD-10', 200, 0.3),
        ...finished('COD-11', 300, 0.3),
        ...finished('COD-12', 400, 0.3)
      ];
      expect(
        rules(
          input({
            segments: [
              ...small,
              ...finished('COD-1', 10, 0.8),
              ...finished('COD-2', 20, 0.8)
            ]
          })
        )
      ).toEqual([]);
    });

    it('does not fire without a done ticket this week', () => {
      expect(rules(input({ segments: month }))).toEqual([]);
    });
  });

  describe('ids of slower', () => {
    const slow = (now: Date, extra: string[] = []) =>
      flowFindings(
        input({
          segments: [
            ...finished('COD-10', 200, 2),
            ...finished('COD-11', 300, 2),
            ...finished('COD-12', 400, 2),
            ...finished('COD-1', 10, 10),
            ...extra.flatMap((t) => finished(t, 20, 10))
          ]
        }),
        now
      ).find((f) => f.rule === 'slower');

    it('holds for the week whatever tickets stand behind it', () => {
      const a = slow(NOW);
      const b = slow(NOW, ['COD-2']);
      expect(a?.tickets).not.toEqual(b?.tickets);
      expect(a?.id).toBe(b?.id);
      expect(a?.id).toMatch(/^flow-slower:flow:[0-9a-f]{8}$/);
    });

    it('is another the next week', () => {
      const later = new Date(NOW.getTime() + 7 * 24 * H);
      const next = flowFindings(
        input({
          segments: [
            ...finished('COD-10', 200, 2),
            ...finished('COD-11', 300, 2),
            ...finished('COD-12', 400, 2),
            ...finished('COD-1', 10 + 7 * 24, 10)
          ]
        }),
        later
      ).find((f) => f.rule === 'slower');
      expect(next).toBeUndefined();
      const sameWeekLater = slow(new Date(NOW.getTime() + 2 * H));
      expect(sameWeekLater?.id).toBe(slow(NOW)?.id);
    });
  });

  describe('ids', () => {
    const plans = (...tickets: string[]) =>
      flowFindings(
        input({ waits: tickets.map((t, i) => wait(t, 'plan', 3 + i)) }),
        NOW
      )[0].id;

    it('is flow-<rule>:flow:<8 hex>', () => {
      expect(plans('COD-1')).toMatch(/^flow-plans:flow:[0-9a-f]{8}$/);
    });

    it('holds while the same tickets stand, in any order and at any age', () => {
      expect(plans('COD-1', 'COD-2')).toBe(plans('COD-2', 'COD-1'));
      expect(
        flowFindings(input({ waits: [wait('COD-1', 'plan', 30)] }), NOW)[0].id
      ).toBe(plans('COD-1'));
    });

    it('changes with the tickets and the rule', () => {
      expect(plans('COD-1')).not.toBe(plans('COD-1', 'COD-2'));
      const both = flowFindings(
        input({
          waits: [
            wait('COD-1', 'plan', 3),
            wait('COD-1', 'attended', 3),
            wait('COD-1', 'attended', 3)
          ]
        }),
        NOW
      );
      expect(new Set(both.map((f) => f.id)).size).toBe(2);
    });
  });
});

describe('flowView', () => {
  it('gathers every part', () => {
    const view = flowView(
      input({
        segments: finished('COD-1', 5, 10),
        waits: [wait('COD-1', 'plan', 3)],
        sessions: [session('implement', 6, 5)]
      }),
      NOW
    );
    expect(view.summary.done).toBe(1);
    expect(view.rows.map((r) => r.ticket)).toEqual(['COD-1']);
    expect(view.reasons.map((r) => r.reason)).toEqual(['plan']);
    expect(view.lanes.nuc).toHaveLength(1);
    expect(view.weeks).toHaveLength(5);
    expect(view.findings.map((f) => f.rule)).toEqual(['plans']);
  });
});
