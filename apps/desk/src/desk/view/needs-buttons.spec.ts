import { describe, expect, it } from 'vitest';

import { CONFIRM_MS } from '../constants';
import { model } from '../model';
import type { DeskState } from '../state';

import { NOW, filled } from './fixtures';
import { rowButtons } from './needs-buttons';
import { needsRows } from './overview';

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

/** The filled desk: COD-3 is a review row, COD-4 a plan, COD-6 ready to label, COD-50 an idea */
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

describe('rowButtons', () => {
  it('merges a watched review, asking to confirm first', () => {
    const s = desk();
    const { primary, secondary } = buttons(s, 'COD-3');
    expect(primary).toMatchObject({
      label: 'Merge',
      disabled: false,
      press: { kind: 'merge', ticket: 'COD-3', host: 'nuc', pr: 7 }
    });
    expect(secondary).toMatchObject({
      label: 'Open',
      press: { kind: 'ticket', ticket: 'COD-3' }
    });
    s.controls.mergeConfirm.set('COD-3', NOW.getTime() - 100);
    expect(buttons(s, 'COD-3').primary.label).toBe('Confirm merge');
    s.controls.mergeConfirm.set('COD-3', NOW.getTime() - CONFIRM_MS - 1);
    expect(buttons(s, 'COD-3').primary.label).toBe('Merge');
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

  it('shows one Open, not two, once the primary has become Open', () => {
    // A review without a host that watches it, or without controls
    for (const s of [desk(false), desk(true, false)]) {
      const { primary, secondary } = buttons(s, 'COD-3');
      expect(primary.label).toBe('Open');
      expect(secondary).toBeNull();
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
      const { primary, secondary } = buttons(s, 'COD-3');
      expect(primary.label).toBe('Open');
      expect(secondary).toBeNull();
    }
    // A ticket to label, without controls; an idea keeps its Discard
    expect(buttons(desk(true, false), 'COD-6')).toMatchObject({
      primary: { label: 'Open' },
      secondary: null
    });
    expect(buttons(desk(true, false), 'COD-50').secondary).toMatchObject({
      label: 'Discard'
    });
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

  it('accepts an idea by labelling it, and discards it in Linear', () => {
    const { primary, secondary } = buttons(desk(), 'COD-50');
    expect(primary).toMatchObject({
      label: 'Accept',
      press: { kind: 'label', ticket: 'COD-50' }
    });
    expect(secondary).toMatchObject({ label: 'Discard' });
    expect(secondary?.press.kind).toBe('url');
  });
});
