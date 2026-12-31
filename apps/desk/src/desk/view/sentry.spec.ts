import { describe, expect, it } from 'vitest';

import type { ChatThreadRow } from '../../supabase';
import { CONFIRM_MS } from '../constants';
import { model } from '../model';
import type { DeskState } from '../state';

import { NOW, filled, sentryIssue, sentryReport } from './fixtures';
import {
  SENTRY_REASONS,
  sentryAsk,
  sentryButtons,
  sentryOfTitle,
  sentryWake
} from './sentry';

const thread = (
  id: string,
  title: string,
  at = '2026-10-29T08:00:00Z',
  status: ChatThreadRow['status'] = 'open'
): ChatThreadRow => ({
  id,
  title,
  status,
  labels: [],
  created_at: at,
  updated_at: at,
  reopened_at: null
});

describe('sentryAsk', () => {
  const row = { id: 'COD-4', shortId: 'CMS-2Z', title: 'CMS-2Z: page fails' };

  it('starts a thread about the short id and what fails when there is none', () => {
    expect(sentryAsk(row, [])).toEqual({
      count: 0,
      press: { kind: 'ask', text: 'Question about CMS-2Z "page fails": ' }
    });
  });

  it('counts every thread and resumes the newest open one', () => {
    const threads = [
      thread('a', 'Question about CMS-2Z', '2026-10-29T08:00:00Z'),
      thread('b', 'Question about CMS-2Z', '2026-10-29T09:00:00Z', 'closed')
    ];
    expect(sentryAsk(row, threads)).toEqual({
      count: 2,
      press: { kind: 'chat-thread', thread: 'a' }
    });
    expect(sentryAsk(row, threads.slice(1)).press.kind).toBe('ask');
  });

  it('goes by the ticket for a card without a short id', () => {
    expect(
      sentryAsk({ id: 'COD-4', shortId: null, title: 'Odd event' }, []).press
    ).toEqual({ kind: 'ask', text: 'Question about COD-4 "Odd event": ' });
  });
});

/** The filled desk with one sentry ticket, COD-70, of the given verdict and labels; controls on unless asked off */
const desk = (
  verdict: 'bug' | 'transient' | 'noise' = 'bug',
  labels: string[] = ['sentry'],
  controls = true
): DeskState => {
  const s = filled();
  s.data.buckets.set('unstarted', [
    ...(s.data.buckets.get('unstarted') ?? []),
    sentryIssue('COD-70', 'CMS-7', { labels })
  ]);
  s.details.set('COD-70', {
    steps: 0,
    done: 0,
    next: null,
    idea: null,
    sentry: sentryReport({ verdict }),
    blockedBy: [],
    pr: null,
    prAt: null
  });
  if (controls)
    s.controls.target = {
      supabaseUrl: 'https://x.supabase.co',
      controlToken: 't'
    };
  return s;
};

const buttons = (s: DeskState) => {
  const m = model(s, NOW);
  const r = m.sentry.find((x) => x.id === 'COD-70');
  if (!r) throw new Error('no sentry row');
  return sentryButtons(r, m, s, NOW.getTime());
};

const command = (status: string, note: string | null = null) => ({
  id: 1,
  at: NOW.toISOString(),
  host: 'nuc',
  kind: 'sentry-dismiss',
  args: { ticket: 'COD-70', reason: 'expected' },
  actor: 'desk',
  status,
  applied_at: status === 'pending' ? null : NOW.toISOString(),
  note
});

describe('sentryButtons', () => {
  it('offers Fix, Snooze and Dismiss on a bug', () => {
    const b = buttons(desk());
    expect(b.badge).toBeNull();
    expect(b.fix).toEqual({
      label: 'Fix',
      press: { kind: 'label', ticket: 'COD-70' },
      disabled: false
    });
    expect(b.snooze).toMatchObject({
      label: 'Snooze',
      press: { kind: 'sentry-snooze', ticket: 'COD-70' },
      disabled: false
    });
    expect(b.dismiss?.label).toBe('Dismiss');
    expect(b.dismiss?.press('not a bug')).toEqual({
      kind: 'sentry-dismiss',
      ticket: 'COD-70',
      reason: 'not a bug'
    });
    expect(SENTRY_REASONS).toEqual(['expected', "won't fix", 'not a bug']);
  });

  it.each(['transient', 'noise'] as const)(
    'offers Dismiss alone on %s',
    (verdict) => {
      const b = buttons(desk(verdict));
      expect(b.fix).toBeNull();
      expect(b.snooze).toBeNull();
      expect(b.dismiss?.label).toBe('Dismiss');
    }
  );

  it('offers nothing without desk controls', () => {
    expect(buttons(desk('bug', ['sentry'], false))).toEqual({
      badge: null,
      fix: null,
      snooze: null,
      dismiss: null,
      note: ''
    });
  });

  it('shows queued instead of the buttons on a ticket with the ready label', () => {
    const b = buttons(desk('bug', ['sentry', 'agent:ready']));
    expect(b).toMatchObject({
      badge: 'queued',
      fix: null,
      snooze: null,
      dismiss: null
    });
  });

  it('shows the agent state of a ticket the queue works', () => {
    expect(buttons(desk('bug', ['sentry', 'agent:working'])).badge).toBe(
      'working'
    );
    expect(
      buttons(desk('transient', ['sentry', 'agent:working'])).dismiss
    ).toBeNull();
  });

  it('asks to confirm the Fix, then shows queued while it is sent and after', () => {
    const s = desk();
    s.controls.labelConfirm.set('COD-70', NOW.getTime() - 1000);
    expect(buttons(s).fix?.label).toBe('Confirm fix');
    s.controls.labelConfirm.set('COD-70', NOW.getTime() - CONFIRM_MS - 1);
    expect(buttons(s).fix?.label).toBe('Fix');
    s.controls.labelling.add('COD-70');
    expect(buttons(s)).toMatchObject({ badge: 'queued', fix: null });
    s.controls.labelling.delete('COD-70');
    s.controls.labelled.set('COD-70', NOW.getTime());
    expect(buttons(s)).toMatchObject({ badge: 'queued', fix: null });
  });

  it('keeps Fix and shows why the label failed', () => {
    const s = desk();
    s.controls.labelNotes.set('COD-70', 'Linear said no');
    const b = buttons(s);
    expect(b.fix?.label).toBe('Fix');
    expect(b.note).toBe('Linear said no');
  });

  it('disables Snooze while one is in flight and shows its refusal', () => {
    const s = desk();
    s.controls.snoozing.add('COD-70');
    s.controls.snoozeNotes.set('COD-70', 'refused');
    const b = buttons(s);
    expect(b.snooze?.disabled).toBe(true);
    expect(b.note).toBe('refused');
  });

  it('reads Dismiss as dismissing… while it is sent or waits, and dismissed once applied', () => {
    const sending = desk();
    sending.controls.sentrySending.add('COD-70');
    expect(buttons(sending).dismiss).toMatchObject({
      label: 'dismissing…',
      disabled: true
    });
    const pending = desk();
    pending.data.deskCommands = [command('pending')];
    expect(buttons(pending).dismiss).toMatchObject({
      label: 'dismissing…',
      disabled: true
    });
    const applied = desk();
    applied.data.deskCommands = [command('applied')];
    expect(buttons(applied).dismiss).toMatchObject({
      label: 'dismissed',
      disabled: true
    });
  });

  it('keeps Dismiss ready and shows the refusal', () => {
    const s = desk();
    s.data.deskCommands = [command('refused', 'not on this host')];
    const b = buttons(s);
    expect(b.dismiss).toMatchObject({ label: 'Dismiss', disabled: false });
    expect(b.note).toBe('not on this host');
    s.controls.sentryNotes.set('COD-70', 'The command failed.');
    expect(buttons(s).note).toBe('The command failed.');
  });
});

describe('sentryWake', () => {
  const wake = (s: DeskState) => {
    const m = model(s, NOW);
    const r = m.sentry.find((x) => x.id === 'COD-70');
    if (!r) throw new Error('no sentry row');
    return sentryWake(r, m, s);
  };

  it('wakes the ticket, disabled while a snooze is in flight', () => {
    const s = desk();
    expect(wake(s)).toEqual({
      label: 'Wake',
      press: { kind: 'wake', ticket: 'COD-70' },
      disabled: false
    });
    s.controls.snoozing.add('COD-70');
    expect(wake(s)?.disabled).toBe(true);
  });

  it('is none without desk controls', () => {
    expect(wake(desk('bug', ['sentry'], false))).toBeNull();
  });
});

describe('a sentry snooze row', () => {
  const snoozed = (kind: string, labels = ['sentry']) => {
    const s = desk('bug', labels);
    s.data.snoozes = [
      {
        ticket: 'COD-70',
        kind,
        event_at: NOW.toISOString(),
        at: NOW.toISOString(),
        actor: 'desk'
      }
    ];
    return model(s, NOW).sentry.find((r) => r.id === 'COD-70');
  };

  it('snoozes the card, and a snooze of another kind does not', () => {
    expect(snoozed('sentry')?.snoozed).toBe(true);
    expect(snoozed('review')?.snoozed).toBe(false);
  });

  it('does not snooze a ticket that has an Agent label', () => {
    expect(snoozed('sentry', ['sentry', 'agent:ready'])?.snoozed).toBe(false);
  });
});

describe('sentryOfTitle', () => {
  it('finds the row a title names first, reading nothing for a title without an id', () => {
    const rows = [{ id: 'COD-4', shortId: 'CMS-2Z' }];
    expect(sentryOfTitle('Question about CMS-2Z', () => rows)).toBe(rows[0]);
    expect(sentryOfTitle('Question about CMS-30', () => rows)).toBeUndefined();
    expect(
      sentryOfTitle('Docs search finds nothing', () => {
        throw new Error('read');
      })
    ).toBeUndefined();
  });
});
