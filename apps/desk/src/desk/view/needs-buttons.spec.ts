import { describe, expect, it } from 'vitest';

import { CONFIRM_MS, GH_PR } from '../constants';
import { model } from '../model';
import { parseApplyList } from '../parsers';
import type { DeskState } from '../state';

import { NOW, activity, filled, runs, view } from './fixtures';
import { type Loop, loopsOf } from './loops';
import {
  ITEM_MAX,
  loopButton,
  loopButtonsOf,
  loopEmphasis,
  loopSecondaryOf,
  phonePrButton,
  rowButtons
} from './needs-buttons';
import { type NeedsRow, needsRows } from './overview';

const WATCH = {
  'COD-3': {
    pr: 7,
    state: 'open',
    threads: 0,
    conflicting: false,
    mergeable: 'MERGEABLE',
    ci: 'SUCCESS',
    copilot: 'none'
  }
};

/** The filled desk: COD-3 is a review row, COD-4 a plan, COD-6 ready to label */
const desk = (watch = true, controls = true): DeskState => {
  const s = filled();
  if (s.data.runs && watch)
    s.data.runs = {
      ...s.data.runs,
      watches: [{ host: 'nuc', at: NOW.toISOString(), watch: WATCH }]
    };
  if (controls)
    s.controls.target = {
      supabaseUrl: 'https://x.supabase.co',
      controlToken: 't'
    };
  return s;
};

const buttons = (s: DeskState, ticket: string) => {
  const m = model(s, NOW);
  const row = needsRows(m, new Map(), NOW).find((r) => r.ticket === ticket);
  if (!row) throw new Error(`no row for ${ticket}`);
  return rowButtons(m, s, row, NOW.getTime());
};

describe('phonePrButton', () => {
  const RERUN = { kind: 'rerun', ticket: 'COD-3', host: 'nuc', pr: 7 } as const;
  const MERGE = { ...RERUN, kind: 'merge' } as const;
  const command = (
    kind: string,
    status: string,
    note: string | null = null
  ) => ({
    id: 1,
    at: NOW.toISOString(),
    host: 'nuc',
    kind,
    args: { ticket: 'COD-3', pr: 7 },
    actor: 'desk',
    status,
    applied_at: status === 'pending' ? null : NOW.toISOString(),
    note
  });
  const button = (
    s: DeskState,
    action: typeof RERUN | typeof MERGE
  ): ReturnType<typeof phonePrButton> =>
    phonePrButton(model(s, NOW), s, action, NOW.getTime());

  it('is disabled without desk controls', () => {
    const s = desk(true, false);
    expect(button(s, RERUN)).toMatchObject({
      label: 'Rerun',
      disabled: true,
      title: 'no desk controls'
    });
    expect(button(s, MERGE)).toMatchObject({
      label: 'Merge',
      disabled: true,
      title: 'no desk controls'
    });
  });

  it('offers Rerun, then rerunning… while it is sent or pending', () => {
    const s = desk();
    expect(button(s, RERUN)).toMatchObject({
      label: 'Rerun',
      disabled: false,
      press: RERUN
    });
    s.controls.prSending.add('COD-3 7 rerun');
    expect(button(s, RERUN)).toMatchObject({
      label: 'rerunning…',
      disabled: true
    });
    const pending = desk();
    pending.data.deskCommands = [command('rerun', 'pending')];
    expect(button(pending, RERUN).label).toBe('rerunning…');
  });

  it('says rerun asked once applied, until the watch reports again', () => {
    const s = desk();
    s.data.deskCommands = [command('rerun', 'applied')];
    expect(button(s, RERUN)).toMatchObject({
      label: 'rerun asked',
      disabled: true,
      title: 'waiting for the checks'
    });
  });

  it('stays rerun asked while a newer report still reads the checks failed, for a while', () => {
    const s = desk();
    const later = new Date(NOW.getTime() + 60_000).toISOString();
    if (s.data.runs)
      s.data.runs.watches = [
        {
          host: 'nuc',
          at: later,
          watch: { 'COD-3': { ...WATCH['COD-3'], ci: 'FAILURE', at: later } }
        }
      ];
    s.data.deskCommands = [command('rerun', 'applied')];
    const at = (ms: number) =>
      phonePrButton(model(s, NOW), s, RERUN, NOW.getTime() + ms).label;
    expect(at(60_000)).toBe('rerun asked');
    expect(at(11 * 60_000)).toBe('Rerun');
  });

  it('does not hold an applied rerun on a failing state the green checks outlived', () => {
    const s = desk();
    const later = new Date(NOW.getTime() + 60_000).toISOString();
    if (s.data.runs)
      s.data.runs.watches = [
        {
          host: 'nuc',
          at: later,
          watch: {
            'COD-3': {
              ...WATCH['COD-3'],
              state: 'failing',
              ci: 'SUCCESS',
              at: later
            }
          }
        }
      ];
    s.data.deskCommands = [command('rerun', 'applied')];
    expect(
      phonePrButton(model(s, NOW), s, RERUN, NOW.getTime() + 60_000).label
    ).toBe('Rerun');
  });

  it('puts the refusal note on a Rerun that can be pressed again', () => {
    const s = desk();
    s.data.deskCommands = [command('rerun', 'refused', 'no failed run')];
    expect(button(s, RERUN)).toMatchObject({
      label: 'Rerun',
      disabled: false,
      note: 'no failed run'
    });
  });

  it('puts a send failure or a refused merge on the phone button as a note', () => {
    const s = desk();
    s.controls.prNotes.set('COD-3 7 rerun', 'network error');
    expect(button(s, RERUN).note).toBe('network error');
    s.data.deskCommands = [command('merge', 'refused', 'checks failing')];
    expect(button(s, MERGE)).toMatchObject({
      label: 'Merge',
      note: 'checks failing'
    });
  });

  it('shares the Merge states of a Needs you row', () => {
    const s = desk();
    expect(button(s, MERGE)).toMatchObject({
      label: 'Merge',
      disabled: false,
      press: MERGE
    });
    s.controls.mergeConfirm.set('COD-3', NOW.getTime() - 100);
    expect(button(s, MERGE).label).toBe('Confirm merge');
    s.controls.prSending.add('COD-3 7 merge');
    expect(button(s, MERGE)).toMatchObject({
      label: 'merging…',
      disabled: true
    });
    const queued = desk();
    queued.data.deskCommands = [command('merge', 'applied')];
    expect(button(queued, MERGE).label).toBe('in the merge queue');
  });

  it('disables Merge with the blocker, and when the watch holds no PR', () => {
    const failing = desk();
    if (failing.data.runs)
      failing.data.runs = {
        ...failing.data.runs,
        watches: [
          {
            host: 'nuc',
            at: NOW.toISOString(),
            watch: { 'COD-3': { ...WATCH['COD-3'], ci: 'FAILURE' } }
          }
        ]
      };
    expect(button(failing, MERGE)).toMatchObject({
      label: 'Merge',
      disabled: true,
      title: 'checks failure'
    });
    expect(button(desk(false), MERGE)).toMatchObject({
      disabled: true,
      title: 'the watch holds no PR for this ticket'
    });
  });
});

describe('rowButtons', () => {
  it('merges a watched review, asking to confirm first', () => {
    const s = desk();
    const { primary, menu } = buttons(s, 'COD-3');
    expect(primary).toMatchObject({
      label: 'Merge',
      disabled: false,
      press: { kind: 'merge', ticket: 'COD-3', host: 'nuc', pr: 7 }
    });
    expect(menu).toContainEqual(
      expect.objectContaining({
        label: 'Open ticket',
        press: { kind: 'ticket', ticket: 'COD-3' }
      })
    );
    s.controls.mergeConfirm.set('COD-3', NOW.getTime() - 100);
    expect(buttons(s, 'COD-3').primary.label).toBe('Confirm merge');
    s.controls.mergeConfirm.set('COD-3', NOW.getTime() - CONFIRM_MS - 1);
    expect(buttons(s, 'COD-3').primary.label).toBe('Merge');
  });

  it('draws the button that settles a row filled, and the others plain', () => {
    const s = desk();
    expect(buttons(s, 'COD-3').emphasis).toBe(true);
    expect(buttons(s, 'COD-6').emphasis).toBe(false);
  });

  it('opens instead of merging when the watch still holds an older PR', () => {
    const s = desk();
    const m = model(s, NOW);
    const row = needsRows(m, new Map(), NOW).find((r) => r.ticket === 'COD-3');
    if (!row) throw new Error('no row for COD-3');
    const newer: NeedsRow = { ...row, pr: 8 };
    expect(rowButtons(m, s, newer, NOW.getTime()).primary.label).toBe('Open');
  });

  it('shows a merge in flight, and why one cannot be pressed', () => {
    const sending = desk();
    sending.controls.prSending.add('COD-3 7 merge');
    expect(buttons(sending, 'COD-3').primary).toMatchObject({
      label: 'merging…',
      disabled: true
    });
    const failing = desk();
    if (failing.data.runs)
      failing.data.runs = {
        ...failing.data.runs,
        watches: [
          {
            host: 'nuc',
            at: NOW.toISOString(),
            watch: { 'COD-3': { ...WATCH['COD-3'], ci: 'FAILURE' } }
          }
        ]
      };
    expect(buttons(failing, 'COD-3').primary).toMatchObject({
      label: 'Merge',
      disabled: true,
      title: 'checks failure'
    });
  });

  it('opens the review when no host watches it or there are no controls', () => {
    expect(buttons(desk(false), 'COD-3').primary).toMatchObject({
      label: 'Open',
      press: { kind: 'ticket', ticket: 'COD-3' }
    });
    expect(buttons(desk(true, false), 'COD-3').primary.label).toBe('Open');
  });

  describe('a question with a gate:rerun and failed checks', () => {
    /** COD-4 asks a question, its PR failed in the watch, controls on or off */
    const rerunDesk = (controls = true): DeskState => {
      const s = desk(true, controls);
      s.data.runs = {
        ...runs(
          view({
            table: {
              before: [{ ticket: 'COD-4', kind: 'question' }],
              label: [],
              after: []
            }
          })
        ),
        watches: [
          {
            host: 'nuc',
            at: NOW.toISOString(),
            watch: {
              'COD-4': {
                ...WATCH['COD-3'],
                pr: 9,
                state: 'failing',
                ci: 'FAILURE'
              }
            }
          }
        ]
      };
      s.data.activity = {
        ...(s.data.activity ?? activity),
        rows: [
          {
            when: '2026-10-29 10:00',
            ticket: 'COD-4',
            actor: 'agent',
            change: 'comment: **Agent needs input** `gate:rerun`: CI flaked'
          }
        ]
      };
      return s;
    };

    const asked = (s: DeskState) => {
      const m = model(s, NOW);
      const row = needsRows(m, new Map(), NOW).find(
        (r) => r.ticket === 'COD-4'
      );
      if (!row) throw new Error('no row for COD-4');
      return { m, row };
    };

    it('offers a filled Rerun on the watched PR', () => {
      const s = rerunDesk();
      const { m, row } = asked(s);
      expect(row.action.kind).toBe('rerun');
      const b = rowButtons(m, s, row, NOW.getTime());
      expect(b.primary).toMatchObject({
        label: 'Rerun',
        disabled: false,
        press: { kind: 'rerun', ticket: 'COD-4', host: 'nuc', pr: 9 }
      });
      expect(b.emphasis).toBe(true);
    });

    it('stays Answer when the watch froze failing but the checks are green', () => {
      const s = rerunDesk();
      if (s.data.runs)
        s.data.runs.watches = [
          {
            host: 'nuc',
            at: NOW.toISOString(),
            watch: {
              'COD-4': {
                ...WATCH['COD-3'],
                pr: 9,
                state: 'failing',
                ci: 'SUCCESS'
              }
            }
          }
        ];
      const { m, row } = asked(s);
      expect(row.action.kind).toBe('answer');
      expect(rowButtons(m, s, row, NOW.getTime()).primary.label).toBe('Answer');
    });

    it('stays Answer without desk controls', () => {
      const s = rerunDesk(false);
      const { m, row } = asked(s);
      expect(row.action.kind).toBe('answer');
      expect(rowButtons(m, s, row, NOW.getTime()).primary.label).toBe('Answer');
    });

    it('answers in Linear when the watch entry is gone', () => {
      const s = rerunDesk();
      const { m, row } = asked(s);
      m.watch.delete('COD-4');
      expect(rowButtons(m, s, row, NOW.getTime()).primary.label).toBe('Answer');
    });
  });

  it('shows one Open, not two, once the primary has become Open', () => {
    // A review without a host that watches it, or without controls
    for (const s of [desk(false), desk(true, false)]) {
      const { primary, menu } = buttons(s, 'COD-3');
      expect(primary.label).toBe('Open');
      expect(menu.map((i) => i.label)).not.toContain('Open ticket');
    }
    // A PR the watch has merged or closed
    for (const state of ['merged', 'closed']) {
      const s = desk();
      const run = s.data.runs;
      if (run)
        s.data.runs = {
          ...run,
          watches: [
            {
              host: 'nuc',
              at: NOW.toISOString(),
              watch: { 'COD-3': { ...WATCH['COD-3'], state } }
            }
          ]
        };
      const { primary, menu } = buttons(s, 'COD-3');
      expect(primary.label).toBe('Open');
      expect(menu.map((i) => i.label)).not.toContain('Open ticket');
    }
    // A ticket to label, without controls
    const ready = buttons(desk(true, false), 'COD-6');
    expect(ready.primary.label).toBe('Open');
    expect(ready.menu.map((i) => i.label)).not.toContain('Open ticket');
  });

  it('opens the plan to approve it, in the ticket page', () => {
    const { primary } = buttons(desk(), 'COD-4');
    expect(primary.label).toBe('Approve');
    expect(primary.press).toMatchObject({ kind: 'url' });
  });

  it('labels a ready ticket after a confirmation, and says what became of it', () => {
    const s = desk();
    expect(buttons(s, 'COD-6').primary).toMatchObject({
      label: 'agent:ready',
      press: { kind: 'label', ticket: 'COD-6' }
    });
    s.controls.labelConfirm.set('COD-6', NOW.getTime() - 100);
    expect(buttons(s, 'COD-6').primary.label).toBe('Confirm agent:ready');
    s.controls.labelling.add('COD-6');
    expect(buttons(s, 'COD-6').primary).toMatchObject({
      label: 'labelling…',
      disabled: true
    });
    s.controls.labelling.delete('COD-6');
    s.controls.labelled.set('COD-6', NOW.getTime() - 100);
    expect(buttons(s, 'COD-6').primary.label).toBe('labelled');
  });

  it('keeps Snooze last, behind a rule, and only with controls', () => {
    const { menu } = buttons(desk(), 'COD-4');
    expect(menu.at(-1)).toMatchObject({
      label: 'Snooze',
      separated: true,
      press: { kind: 'snooze', ticket: 'COD-4' }
    });
    expect(menu.filter((i) => i.separated)).toHaveLength(1);
    expect(
      buttons(desk(true, false), 'COD-4').menu.map((i) => i.label)
    ).not.toContain('Snooze');
  });

  it('offers a Copilot review where the watch has not had one asked', () => {
    const s = desk();
    expect(buttons(s, 'COD-3').menu).toContainEqual(
      expect.objectContaining({
        label: 'Request Copilot review',
        press: { kind: 'copilot', ticket: 'COD-3', host: 'nuc', pr: 7 }
      })
    );
    s.controls.prSending.add('COD-3 7 copilot');
    expect(buttons(s, 'COD-3').menu).toContainEqual(
      expect.objectContaining({ label: 'Copilot…', disabled: true })
    );
    expect(
      buttons(desk(false), 'COD-3').menu.map((i) => i.label)
    ).not.toContain('Request Copilot review');
  });

  it('offers no Copilot review off a review row, nor for a PR the watch does not hold', () => {
    const s = desk();
    if (s.data.runs)
      s.data.runs = {
        ...s.data.runs,
        watches: [
          {
            host: 'nuc',
            at: NOW.toISOString(),
            watch: {
              ...WATCH,
              'COD-4': WATCH['COD-3']
            }
          }
        ]
      };
    expect(buttons(s, 'COD-4').menu.map((i) => i.label)).not.toContain(
      'Request Copilot review'
    );
    const other = desk();
    if (other.data.runs)
      other.data.runs = {
        ...other.data.runs,
        watches: [
          {
            host: 'nuc',
            at: NOW.toISOString(),
            watch: { 'COD-3': { ...WATCH['COD-3'], pr: 8 } }
          }
        ]
      };
    expect(buttons(other, 'COD-3').menu.map((i) => i.label)).not.toContain(
      'Request Copilot review'
    );
  });

  it('carries the notes of a refused snooze and Copilot request', () => {
    const s = desk();
    s.controls.snoozeNotes.set('COD-3', 'not snoozed');
    s.controls.prNotes.set('COD-3 7 copilot', 'no seat');
    expect(buttons(s, 'COD-3').note).toBe('not snoozed · no seat');
    expect(buttons(desk(), 'COD-3').note).toBe('');
  });

  it('names the second open item by what it opens, and drops one the PR already opens', () => {
    const row: NeedsRow = {
      ticket: 'renovate',
      title: 'Bump x',
      sub: '',
      kind: 'plan',
      ageMs: null,
      action: { kind: 'approve', label: 'Approve', target: GH_PR + 9 },
      secondary: { kind: 'open', label: 'Open', target: GH_PR + 9 },
      pr: 9,
      before: [],
      snooze: null,
      snoozed: false,
      settled: null,
      gap: null
    };
    const s = desk();
    const m = model(s, NOW);
    const labels = (r: NeedsRow) =>
      rowButtons(m, s, r, NOW.getTime()).menu.map((i) => i.label);
    // The primary button opens the PR already
    expect(labels(row)).toEqual([]);
    const linear = 'https://linear.app/x/issue/COD-1';
    expect(
      labels({
        ...row,
        action: { ...row.action, target: linear },
        secondary: { kind: 'open', label: 'Open', target: linear }
      })
    ).toEqual(['Open PR #9']);
    expect(
      labels({
        ...row,
        pr: null,
        action: { ...row.action, target: linear },
        secondary: { kind: 'open', label: 'Open', target: linear }
      })
    ).toEqual([]);
    expect(
      labels({
        ...row,
        pr: null,
        secondary: { kind: 'open', label: 'Open', target: linear }
      })
    ).toEqual(['Open in Linear']);
    expect(labels({ ...row, ticket: 'COD-4', pr: null })).toEqual([
      'Open ticket'
    ]);
  });
});

describe('loopButtonsOf', () => {
  it('gives each loop the button loopButton gives it', () => {
    const s = desk();
    const m = model(s, NOW);
    const rows = needsRows(m, s.details, NOW);
    const of = loopButtonsOf(m, s, rows, NOW.getTime());
    const all = loopsOf(m, s.details, NOW);
    expect(all.length).toBeGreaterThan(0);
    for (const l of all)
      expect(of(l)).toEqual(loopButton(m, s, l, rows, NOW.getTime()));
  });
});

describe('the recovery buttons of a loop', () => {
  const refused = (
    id: number,
    kind: string,
    args: Record<string, unknown>,
    host = 'mac'
  ) => ({
    state: 'refused' as const,
    note: 'checks failing',
    id,
    host,
    kind,
    args
  });
  const stopped: Loop = {
    id: 'apply-stopped:COD-5',
    kind: 'apply-stopped',
    group: 'broken',
    ticket: 'COD-5',
    since: null,
    title: null,
    why: 'stopped',
    detail: null,
    action: { kind: 'apply-retry', label: 'Retry apply', target: 'COD-5' }
  };
  const loopOf = (id: number, key: string, label: string): Loop => ({
    id: `command-refused:${key}`,
    kind: 'command-refused',
    group: 'broken',
    ticket: key.startsWith('COD') ? key.split(' ')[0] : null,
    since: null,
    title: null,
    why: 'checks failing',
    detail: null,
    action: {
      kind: label === 'Resend' ? 'resend' : 'command-dismiss',
      label,
      target: String(id)
    }
  });
  const world = () => {
    const s = desk();
    const m = {
      ...model(s, NOW),
      prCommands: new Map([
        ['COD-3 7 merge', refused(41, 'merge', { ticket: 'COD-3', pr: 7 })]
      ]),
      platformCommands: new Map([
        [
          'restart cdwr-cms-acme',
          refused(42, 'restart', { tenant: 'acme', app: 'cdwr-cms-acme' })
        ]
      ])
    };
    return { s, m };
  };
  const now = NOW.getTime();

  it('is Retry apply on a stopped apply list, sent to the watching host or the controls`', () => {
    const { s, m } = world();
    expect(loopButtonsOf(m, s, [], now)(stopped)).toEqual({
      label: 'Retry apply',
      press: { kind: 'apply-retry', ticket: 'COD-5', host: m.controls?.host },
      disabled: false
    });
    expect(loopSecondaryOf(m, s)(stopped)).toBeNull();
  });

  it('sends a ticket the watch holds to the host that watches it', () => {
    const { s, m } = world();
    const loop = { ...stopped, ticket: 'COD-3' };
    expect(loopButtonsOf(m, s, [], now)(loop)?.press).toEqual({
      kind: 'apply-retry',
      ticket: 'COD-3',
      host: 'nuc'
    });
  });

  it('is disabled while it is sent or a retry is pending, and shows a refused one`s note', () => {
    const { s, m } = world();
    s.controls.recoverSending.add('retry COD-5');
    expect(loopButtonsOf(m, s, [], now)(stopped)).toMatchObject({
      label: 'Retrying…',
      disabled: true
    });
    s.controls.recoverSending.clear();
    const pending = {
      ...m,
      applyRetries: new Map([['COD-5', { state: 'pending' as const }]])
    };
    expect(loopButtonsOf(pending, s, [], now)(stopped)).toMatchObject({
      label: 'Retrying…',
      disabled: true
    });
    const noted = {
      ...m,
      applyRetries: new Map([['COD-5', refused(9, 'apply-retry', {})]])
    };
    expect(loopButtonsOf(noted, s, [], now)(stopped)).toMatchObject({
      label: 'Retry apply',
      disabled: false,
      note: 'checks failing'
    });
    s.controls.recoverNotes.set('retry COD-5', 'host is silent');
    expect(loopButtonsOf(m, s, [], now)(stopped)?.note).toBe('host is silent');
  });

  it('is Resend with Dismiss beside it on a refused merge, from its own row', () => {
    const { s, m } = world();
    const loop = loopOf(41, 'COD-3 7 merge', 'Resend');
    expect(loopButtonsOf(m, s, [], now)(loop)).toEqual({
      label: 'Resend',
      press: {
        kind: 'resend',
        id: 41,
        host: 'mac',
        command: 'merge',
        args: { ticket: 'COD-3', pr: 7 }
      },
      disabled: false
    });
    expect(loopSecondaryOf(m, s)(loop)).toEqual({
      label: 'Dismiss',
      press: { kind: 'command-dismiss', id: 41, host: 'mac' },
      disabled: false
    });
  });

  it('is Dismiss alone on a refused restart, a ticketless loop', () => {
    const { s, m } = world();
    const loop = loopOf(42, 'restart cdwr-cms-acme', 'Dismiss');
    expect(loopButtonsOf(m, s, [], now)(loop)).toMatchObject({
      label: 'Dismiss',
      press: { kind: 'command-dismiss', id: 42, host: 'mac' }
    });
    expect(loopSecondaryOf(m, s)(loop)).toBeNull();
  });

  it('says sending while a Resend or Dismiss is in flight', () => {
    const { s, m } = world();
    s.controls.recoverSending.add('resend 41').add('dismiss 41');
    const loop = loopOf(41, 'COD-3 7 merge', 'Resend');
    expect(loopButtonsOf(m, s, [], now)(loop)).toMatchObject({
      label: 'Resending…',
      disabled: true
    });
    expect(loopSecondaryOf(m, s)(loop)).toMatchObject({
      label: 'Dismissing…',
      disabled: true
    });
  });

  it('is none without desk controls, or for a refused row the model no longer holds', () => {
    const { s, m } = world();
    const loop = loopOf(41, 'COD-3 7 merge', 'Resend');
    s.controls.target = null;
    expect(loopButtonsOf(m, s, [], now)(loop)).toBeNull();
    expect(loopButtonsOf(m, s, [], now)(stopped)).toBeNull();
    s.controls.target = {
      supabaseUrl: 'https://x.supabase.co',
      controlToken: 't'
    };
    expect(
      loopButtonsOf(m, s, [], now)(loopOf(99, 'COD-3 7 merge', 'Resend'))
    ).toBeNull();
  });
});

describe('loopButton', () => {
  const applyList = (...lines: string[]) =>
    parseApplyList([
      {
        body: ['**Agent: PR ready**', '', 'Apply list:', ...lines].join('\n'),
        createdAt: '1'
      }
    ]);
  const command = (kind: string, status: string, args: object, note = '') => ({
    id: 1,
    at: NOW.toISOString(),
    host: 'nuc',
    kind,
    args,
    actor: 'desk',
    status,
    applied_at: status === 'pending' ? null : NOW.toISOString(),
    note: note || null
  });

  /** The filled desk's COD-5 holds one hand-off line; `lines` are what its apply list adds, `items` replaces the hand-offs */
  const handoff = (
    options: { items?: string[]; lines?: string[]; controls?: boolean } = {}
  ): DeskState => {
    const s = desk(true, options.controls ?? true);
    if (s.data.runs)
      s.data.runs = {
        ...s.data.runs,
        qv: view({
          table: {
            before: [],
            label: [],
            after: [
              {
                ticket: 'COD-5',
                kind: 'handoffs',
                items: options.items ?? ['check it']
              }
            ]
          }
        })
      };
    if (options.lines) s.liveApply.set('COD-5', applyList(...options.lines));
    return s;
  };

  const press = (s: DeskState, id: string) => {
    const m = model(s, NOW);
    const loop = loopsOf(m, s.details, NOW).find((l) => l.id === id);
    if (!loop) throw new Error(`no loop ${id}`);
    return loopButton(m, s, loop, needsRows(m, s.details, NOW), NOW.getTime());
  };
  const ticket = (s: DeskState) => press(s, 'handoff:COD-5');

  describe('the Needs you row buttons', () => {
    it('is the primary button of the loop row, merge states included', () => {
      const s = desk();
      const m = model(s, NOW);
      const row = needsRows(m, s.details, NOW).find(
        (r) => r.ticket === 'COD-3'
      );
      if (!row) throw new Error('no row');
      const expected = rowButtons(m, s, row, NOW.getTime()).primary;
      expect(expected.label).toBe('Merge');
      expect(press(s, 'review:COD-3')).toEqual(expected);
      s.controls.mergeConfirm.set('COD-3', NOW.getTime() - 100);
      expect(press(s, 'review:COD-3')?.label).toBe('Confirm merge');
      s.controls.prSending.add('COD-3 7 merge');
      expect(press(s, 'review:COD-3')).toMatchObject({
        label: 'merging…',
        disabled: true
      });
    });

    it('carries a refused merge as the row does', () => {
      const s = desk();
      s.data.deskCommands = [
        command(
          'merge',
          'refused',
          { ticket: 'COD-3', pr: 7 },
          'checks failing'
        )
      ];
      const m = model(s, NOW);
      const row = needsRows(m, s.details, NOW).find(
        (r) => r.ticket === 'COD-3'
      );
      if (!row) throw new Error('no row');
      expect(press(s, 'review:COD-3')).toEqual(
        rowButtons(m, s, row, NOW.getTime()).primary
      );
    });

    it('is Approve for a plan, a link to the ticket', () => {
      expect(press(desk(), 'plan:COD-4')).toMatchObject({
        label: 'Approve',
        press: { kind: 'url' },
        disabled: false
      });
    });

    it('is Approve on GitHub for a review the ruleset holds, a link to its PR', () => {
      const s = desk();
      const m = model(s, NOW);
      const loop: Loop = {
        id: 'review:COD-3',
        kind: 'review',
        group: 'waiting',
        ticket: 'COD-3',
        since: null,
        title: null,
        why: 'PR #7',
        detail: null,
        action: {
          kind: 'approve-pr',
          label: 'Approve on GitHub',
          target: GH_PR + 7
        }
      };
      const row: NeedsRow = {
        ticket: 'COD-3',
        title: '',
        sub: '',
        kind: 'review',
        ageMs: null,
        action: loop.action ?? { kind: 'open', label: 'Open', target: '' },
        secondary: null,
        pr: 7,
        before: [],
        snooze: null,
        snoozed: false,
        settled: null,
        gap: null
      };
      const button = loopButton(m, s, loop, [row], NOW.getTime());
      expect(button).toEqual({
        label: 'Approve on GitHub',
        press: { kind: 'url', url: GH_PR + 7 },
        disabled: false
      });
      expect(button && loopEmphasis(loop, button)).toBe(true);
    });

    it('draws the button filled only where its action moves the loop', () => {
      const s = desk();
      const loops = loopsOf(model(s, NOW), s.details, NOW);
      const buttonOf = loopButtonsOf(
        model(s, NOW),
        s,
        needsRows(model(s, NOW), s.details, NOW),
        NOW.getTime()
      );
      const filled = (id: string) => {
        const loop = loops.find((l) => l.id === id);
        const button = loop ? buttonOf(loop) : null;
        return loop && button ? loopEmphasis(loop, button) : null;
      };
      expect(filled('review:COD-3')).toBe(true);
      expect(filled('plan:COD-4')).toBe(true);
      // Done ticks one hand-off line: the row's action is only Open
      expect(filled('handoff:COD-5')).toBe(false);
    });

    it('is null for a label action, which the row opens the ticket for', () => {
      expect(press(desk(), 'label:COD-6')).toBeNull();
    });

    it('is null for a loop without an action', () => {
      const s = desk();
      const m = model(s, NOW);
      const loop: Loop = {
        id: 'merge-queue:COD-5',
        kind: 'merge-queue',
        group: 'broken',
        ticket: 'COD-5',
        title: null,
        since: null,
        why: 'dropped',
        detail: null,
        action: null
      };
      expect(loopButton(m, s, loop, [], NOW.getTime())).toBeNull();
      expect(
        loopButton(
          m,
          s,
          {
            ...loop,
            id: 'command-refused:x',
            kind: 'command-refused',
            ticket: null
          },
          [],
          NOW.getTime()
        )
      ).toBeNull();
    });

    it('is null when no row carries the loop action', () => {
      const s = desk();
      const m = model(s, NOW);
      const loop = loopsOf(m, s.details, NOW).find(
        (l) => l.id === 'review:COD-3'
      );
      if (!loop) throw new Error('no loop');
      expect(loopButton(m, s, loop, [], NOW.getTime())).toBeNull();
    });
  });

  describe('Done', () => {
    const DONE = {
      kind: 'done',
      ticket: 'COD-5',
      item: 'check it',
      section: 'handoff'
    } as const;

    it('ticks the one open hand-off line', () => {
      expect(ticket(handoff())).toEqual({
        label: 'Done',
        press: DONE,
        disabled: false
      });
    });

    it('is null with two open lines, or a hand-off line and an apply item', () => {
      expect(ticket(handoff({ items: ['a', 'b'] }))).toBeNull();
      expect(
        ticket(handoff({ lines: ['- [ ] secret-set X · ok'] }))
      ).toBeNull();
    });

    it('is null without desk controls or a control token', () => {
      expect(ticket(handoff({ controls: false }))).toBeNull();
      const s = handoff();
      s.controls.target = null;
      expect(ticket(s)).toBeNull();
    });

    it('says ticking while it is sent or pending, and done once applied', () => {
      const s = handoff();
      const args = { ticket: 'COD-5', item: 'check it', section: 'handoff' };
      s.controls.doneSending.add('done handoff COD-5 check it');
      expect(ticket(s)).toMatchObject({ label: 'Ticking…', disabled: true });
      s.controls.doneSending.clear();
      s.data.deskCommands = [command('done', 'pending', args)];
      expect(ticket(s)).toMatchObject({ label: 'Ticking…', disabled: true });
      s.data.deskCommands = [command('done', 'applied', args)];
      expect(ticket(s)).toMatchObject({ label: 'done', disabled: true });
    });

    it('is null for a line longer than the desk-command function takes', () => {
      expect(ticket(handoff({ items: ['x'.repeat(ITEM_MAX + 1)] }))).toBeNull();
      expect(ticket(handoff({ items: ['x'.repeat(ITEM_MAX)] }))).not.toBeNull();
    });

    it('is off once the line is dropped or a drop is on its way', () => {
      const s = handoff();
      const args = { ticket: 'COD-5', item: 'check it', note: null };
      s.data.deskCommands = [command('drop', 'applied', args)];
      expect(ticket(s)).toMatchObject({ label: 'dropped', disabled: true });
      s.data.deskCommands = [];
      s.controls.dropSending.add('COD-5 check it');
      expect(ticket(s)).toMatchObject({ label: 'Done', disabled: true });
      s.controls.dropSending.clear();
      s.data.deskCommands = [command('drop', 'pending', args)];
      expect(ticket(s)).toMatchObject({ label: 'Done', disabled: true });
    });

    it('carries why the last press failed or was refused as a note', () => {
      const s = handoff();
      s.controls.doneNotes.set('done handoff COD-5 check it', 'network error');
      expect(ticket(s)).toMatchObject({
        label: 'Done',
        disabled: false,
        note: 'network error'
      });
      s.controls.doneNotes.clear();
      s.data.deskCommands = [
        command(
          'done',
          'refused',
          { ticket: 'COD-5', item: 'check it', section: 'handoff' },
          'not in the comment'
        )
      ];
      expect(ticket(s)).toMatchObject({ note: 'not in the comment' });
    });
  });

  describe('Drop', () => {
    const LINE = '- [ ] secret-set X · applied';
    const DROP = {
      kind: 'drop',
      ticket: 'COD-5',
      item: 'secret-set X · applied',
      note: ''
    } as const;
    const apply = (s: DeskState) => s.liveApply.get('COD-5')?.[0]?.text;

    it('drops the one open apply item that has an outcome, with no note', () => {
      const s = handoff({ items: [], lines: [LINE] });
      expect(apply(s)).toBe('secret-set X · applied');
      expect(ticket(s)).toEqual({
        label: 'Drop',
        press: DROP,
        disabled: false
      });
    });

    it('is null for an apply item the scheduler has not reported on', () => {
      expect(
        ticket(handoff({ items: [], lines: ['- [ ] secret-set X'] }))
      ).toBeNull();
    });

    it('is null with a second line, or without controls', () => {
      expect(ticket(handoff({ items: ['a'], lines: [LINE] }))).toBeNull();
      expect(
        ticket(
          handoff({ items: [], lines: [LINE, '- [ ] secret-set Y · applied'] })
        )
      ).toBeNull();
      expect(
        ticket(handoff({ items: [], lines: [LINE], controls: false }))
      ).toBeNull();
    });

    it('says dropping while it is sent or pending, and dropped once applied', () => {
      const s = handoff({ items: [], lines: [LINE] });
      const args = {
        ticket: 'COD-5',
        item: 'secret-set X · applied',
        note: null
      };
      s.controls.dropSending.add('COD-5 secret-set X · applied');
      expect(ticket(s)).toMatchObject({ label: 'Dropping…', disabled: true });
      s.controls.dropSending.clear();
      s.data.deskCommands = [command('drop', 'pending', args)];
      expect(ticket(s)).toMatchObject({ label: 'Dropping…', disabled: true });
      s.data.deskCommands = [command('drop', 'applied', args)];
      expect(ticket(s)).toMatchObject({ label: 'dropped', disabled: true });
    });

    it('is off while a Done for the same line is on its way', () => {
      const s = handoff({ items: [], lines: [LINE] });
      s.controls.doneSending.add('done handoff COD-5 secret-set X · applied');
      expect(ticket(s)).toMatchObject({ label: 'Drop', disabled: true });
    });

    it('carries a refusal as a note', () => {
      const s = handoff({ items: [], lines: [LINE] });
      s.data.deskCommands = [
        command(
          'drop',
          'refused',
          { ticket: 'COD-5', item: 'secret-set X · applied', note: null },
          'not open'
        )
      ];
      expect(ticket(s)).toMatchObject({ label: 'Drop', note: 'not open' });
    });
  });
});
