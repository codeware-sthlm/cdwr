// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createState } from '../state';
import type { DeskState } from '../state';
import { reviewRecord } from '../view/fixtures';

import { stubDom } from './dom-stubs';
import { FlowBody } from './flow-tab';

beforeEach(() => stubDom());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// A Wednesday, 11:00 in Stockholm (CET)
const NOW = new Date('2026-12-09T10:00:00Z');
const ago = (h: number) => new Date(NOW.getTime() - h * 36e5).toISOString();

const seg = (
  ticket: string,
  phase: 'queued' | 'working' | 'needs-input' | 'review' | 'done',
  from: number,
  to: number | null
) => ({
  ticket,
  phase,
  started_at: ago(from),
  ended_at: to === null ? null : ago(to),
  actor: 'agent' as const
});

const desk = (token = false): DeskState => {
  const s = createState();
  if (token)
    s.controls.target = {
      supabaseUrl: 'https://x.supabase.co',
      controlToken: 't'
    };
  s.data.dismissals = [];
  s.data.flow = {
    segments: [
      seg('COD-1', 'queued', 30, 29),
      seg('COD-1', 'working', 29, 28),
      seg('COD-1', 'done', 20, null),
      seg('COD-2', 'queued', 5, 4),
      seg('COD-2', 'needs-input', 4, null)
    ],
    waits: [
      {
        ticket: 'COD-2',
        started_at: ago(4),
        ended_at: null,
        comment: null,
        reason: 'plan'
      }
    ],
    sessions: []
  };
  return s;
};

const mount = (s: DeskState) => {
  const on = { onNeeds: vi.fn(), onTicket: vi.fn(), onDismiss: vi.fn() };
  return { ...render(<FlowBody state={s} now={NOW} {...on} />), ...on };
};

describe('FlowBody', () => {
  it('waits for the read', () => {
    const s = createState();
    mount(s);
    expect(screen.getByRole('status').textContent).toBe('Loading…');
  });

  it('says so when the read failed', () => {
    const s = createState();
    s.errors.set('flow', { code: 'x', message: 'x' });
    mount(s);
    expect(screen.getByText(/couldn't load/)).toBeTruthy();
  });

  it('says so when the views hold nothing', () => {
    const s = createState();
    s.data.flow = { segments: [], waits: [], sessions: [] };
    mount(s);
    expect(screen.getByText('No flow data yet')).toBeTruthy();
  });

  it('draws four green widgets, the findings, the tables and the charts', () => {
    const { container } = mount(desk());
    const widgets = [...container.querySelectorAll('[data-flow-widget]')];
    expect(widgets.map((w) => w.getAttribute('data-tone'))).toEqual([
      'ok',
      'ok',
      'ok',
      'ok'
    ]);
    expect(container.querySelector('[data-flow-findings]')).not.toBeNull();
    expect(container.querySelector('[data-flow-hours]')).not.toBeNull();
    expect(container.querySelector('[data-flow-timeline]')).not.toBeNull();
    expect(container.querySelector('[data-flow-weeks]')).not.toBeNull();
    expect(container.querySelector('[data-reason="plan"]')).not.toBeNull();
    expect(screen.getAllByRole('list', { name: 'Legend' }).length).toBe(3);
  });

  it('opens a ticket from its timeline row', () => {
    const { container, onTicket } = mount(desk());
    const rows = [...container.querySelectorAll('button[data-ticket]')];
    expect(rows.map((r) => r.getAttribute('data-ticket'))).toEqual([
      'COD-2',
      'COD-1'
    ]);
    fireEvent.click(rows[0]);
    expect(onTicket).toHaveBeenCalledWith('COD-2');
  });

  it('dismisses a finding with its id, and only with a control token', () => {
    // A plan waiting 4 h at 11:00 is a finding; the dismissal needs the token
    const without = mount(desk());
    expect(without.container.querySelector('[data-dismiss]')).toBeNull();
    cleanup();
    const { container, onDismiss } = mount(desk(true));
    const button = container.querySelector('[data-dismiss]') as HTMLElement;
    expect(button.getAttribute('data-dismiss')).toMatch(/^flow-plans:flow:/);
    fireEvent.click(button);
    expect(onDismiss).toHaveBeenCalledWith(
      button.getAttribute('data-dismiss'),
      ''
    );
  });

  it('shows why a dismissal was refused', () => {
    const s = desk(true);
    mount(s);
    const id = (
      document.querySelector('[data-dismiss]') as HTMLElement
    ).getAttribute('data-dismiss') as string;
    cleanup();
    s.controls.dismissNotes.set(id, 'unknown finding');
    mount(s);
    expect(screen.getByText('unknown finding')).toBeTruthy();
  });

  it('hides a dismissed finding', () => {
    const s = desk(true);
    mount(s);
    const id = (
      document.querySelector('[data-dismiss]') as HTMLElement
    ).getAttribute('data-dismiss') as string;
    cleanup();
    s.data.dismissals = [
      { finding_id: id, at: ago(0), actor: 'desk', note: null }
    ];
    mount(s);
    expect(document.querySelector('[data-dismiss]')).toBeNull();
    expect(screen.getByText('Nothing holds tickets up')).toBeTruthy();
  });

  describe('review findings about the flow', () => {
    const flowFinding = {
      id: 'slow-reviews:flow:0a1b2c3d',
      ticket: 'flow',
      kind: 'slow reviews',
      key: 'PRs wait a day for review',
      severity: 'blocks' as const,
      evidence: ['COD-1 waited 26 h', 'COD-2 waited 30 h'],
      fix: 'Review before the morning run'
    };
    const reviewed = (token = false): DeskState => {
      const s = desk(token);
      s.data.reviews = reviewRecord({ findings: [flowFinding] });
      return s;
    };
    const quiet = (): DeskState => {
      const s = createState();
      s.data.dismissals = [];
      s.data.flow = {
        segments: [seg('COD-1', 'done', 20, null)],
        waits: [],
        sessions: []
      };
      return s;
    };

    it('lists one after the rule findings, without an action button', () => {
      const { container } = mount(reviewed(true));
      const rows = [...container.querySelectorAll('[data-finding]')];
      expect(rows.map((r) => r.getAttribute('data-finding'))).toEqual([
        expect.stringMatching(/^flow-plans:flow:/),
        flowFinding.id
      ]);
      const row = rows[1];
      expect(row.textContent).toContain('PRs wait a day for review');
      expect(row.textContent).toContain('AI · slow reviews');
      expect(row.textContent).toContain('Review before the morning run');
      expect(row.textContent).toContain('COD-2 waited 30 h');
      expect(row.querySelectorAll('button').length).toBe(1);
      expect(row.querySelector('[data-dismiss]')).not.toBeNull();
    });

    it('dismisses with its id', () => {
      const { onDismiss } = mount(reviewed(true));
      const button = document.querySelector(
        `[data-dismiss="${flowFinding.id}"]`
      );
      if (!button) throw new Error('no dismiss button');
      fireEvent.click(button);
      expect(onDismiss).toHaveBeenCalledWith(flowFinding.id, '');
    });

    it('is gone once dismissed', () => {
      const s = reviewed(true);
      s.data.dismissals = [
        { finding_id: flowFinding.id, at: ago(0), actor: 'desk', note: null }
      ];
      mount(s);
      expect(
        document.querySelector(`[data-finding="${flowFinding.id}"]`)
      ).toBeNull();
    });

    it('keeps the empty state for when neither kind is open', () => {
      const s = quiet();
      mount(s);
      expect(screen.getByText('Nothing holds tickets up')).toBeTruthy();
      cleanup();
      s.data.reviews = reviewRecord({ findings: [flowFinding] });
      mount(s);
      expect(screen.queryByText('Nothing holds tickets up')).toBeNull();
      expect(
        document.querySelector(`[data-finding="${flowFinding.id}"]`)
      ).not.toBeNull();
    });

    it('leaves the widgets green', () => {
      const s = quiet();
      s.data.reviews = reviewRecord({ findings: [flowFinding] });
      const { container } = mount(s);
      const tones = [...container.querySelectorAll('[data-flow-widget]')].map(
        (w) => w.getAttribute('data-tone')
      );
      expect(tones.every((t) => t === 'ok')).toBe(true);
    });

    it('shows above the empty state when the views hold nothing', () => {
      const s = createState();
      s.data.dismissals = [];
      s.data.flow = { segments: [], waits: [], sessions: [] };
      s.data.reviews = reviewRecord({ findings: [flowFinding] });
      mount(s);
      expect(
        document.querySelector(`[data-finding="${flowFinding.id}"]`)
      ).not.toBeNull();
      expect(screen.getByText('No flow data yet')).toBeTruthy();
      expect(document.querySelector('[data-flow-widget]')).toBeNull();
    });

    it('shows above the error state when the read failed', () => {
      const s = createState();
      s.data.dismissals = [];
      s.errors.set('flow', { code: 'x', message: 'x' });
      s.data.reviews = reviewRecord({ findings: [flowFinding] });
      mount(s);
      expect(
        document.querySelector(`[data-finding="${flowFinding.id}"]`)
      ).not.toBeNull();
      expect(screen.getByText(/couldn't load/)).toBeTruthy();
    });
  });
});
