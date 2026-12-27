// @vitest-environment jsdom
import { fireEvent, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import type { DeskState } from '../state';
import { NOW, filled, guardView, runs, view } from '../view/fixtures';

import { stubDom } from './dom-stubs';
import { GuardAreaPane, GuardPage } from './guard';

beforeEach(() => stubDom());

const target = { supabaseUrl: 'https://x.supabase.co', controlToken: 't' };

const actions = () => ({
  step: vi.fn(),
  apply: vi.fn(),
  holdAdd: vi.fn(() => Promise.resolve(true)),
  holdRemove: vi.fn(() => Promise.resolve(true)),
  area: vi.fn(() => Promise.resolve(true)),
  accept: vi.fn(() => Promise.resolve(true)),
  decline: vi.fn(() => Promise.resolve(true))
});

const zero = {
  merged: 0,
  self_merged: 0,
  reverts: 0,
  health_failed: 0,
  sentry: 0,
  drops: 0,
  copilot: 0,
  reopened: 0,
  cancelled: 0
};

const suggestion = (id: number, over = {}) => ({
  id,
  at: '2026-10-29T10:00:00',
  area: 'cms',
  level: 'self-merge',
  evidence: { merged: 12, reverts: 0 },
  declined_at: null,
  accepted_at: null,
  actor: null,
  ...over
});

const desk = (
  over: Partial<ReturnType<typeof guardView>> | null = {},
  token = true
): DeskState => {
  const s = filled();
  s.data.runs = runs(view(over === null ? {} : { guard: guardView(over) }));
  s.data.guard = {
    holds: [
      {
        glob: 'libs/**',
        reason: 'libs wait',
        actor: 'desk',
        at: '2026-10-29T09:00:00'
      }
    ],
    areas: [
      { area: 'cms', level: 'hold', actor: 'desk', at: '2026-10-29T09:00:00' }
    ],
    record: [],
    suggestions: []
  };
  if (token) s.controls.target = target;
  return s;
};

const mount = (
  s: DeskState,
  a = actions(),
  sending: ReadonlySet<string> = new Set(),
  notes: ReadonlyMap<string, string> = new Map(),
  /** The area whose pane is open */
  area: string | null = null
) => {
  const m = model(s, NOW, null);
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const { container } = render(
    <GuardPage
      m={m}
      now={NOW}
      actions={a}
      sending={sending}
      notes={notes}
      area={area}
      onSelect={onSelect}
      pane={
        area === null ? null : (
          <GuardAreaPane
            m={m}
            now={NOW}
            area={area}
            actions={a}
            sending={sending}
            notes={notes}
            onClose={onClose}
          />
        )
      }
    />
  );
  const all = (sel: string) =>
    Array.from(container.querySelectorAll<HTMLElement>(sel));
  const q = <T extends HTMLElement = HTMLButtonElement>(sel: string) =>
    container.querySelector<T>(sel);
  // The dialog is drawn in a portal, outside the container
  const dialog = <T extends HTMLElement = HTMLButtonElement>(sel: string) =>
    document.body.querySelector<T>(`[role="dialog"] ${sel}`);
  return {
    container,
    a,
    all,
    q,
    dialog,
    onSelect,
    onClose,
    text: container.textContent ?? ''
  };
};

const section = (c: ReturnType<typeof mount>, label: string) =>
  c.q<HTMLElement>(`[data-section="${label}"]`) as HTMLElement;

describe('GuardPage', () => {
  it('draws the six sections, each a card, and no back button', () => {
    const c = mount(desk());
    expect(c.all('[data-section] h2').map((e) => e.textContent)).toEqual([
      'KERNEL RULES',
      'HOLD RULES',
      'AREAS',
      'BUDGETS & CAPS',
      'CAPABILITIES',
      'RECENT HELD PRS'
    ]);
    expect(c.q('h1#guard-title')?.textContent).toBe('Guard');
    expect(c.q('[data-view="agent"]')).toBeNull();
  });

  it('opens an area from its row, by click, Enter and Space', () => {
    const c = mount(desk());
    const row = c.q<HTMLElement>('#guard-row-cms') as HTMLElement;
    expect(row.tabIndex).toBe(0);
    fireEvent.click(row);
    expect(c.onSelect).toHaveBeenLastCalledWith('cms');
    fireEvent.keyDown(row, { key: 'Enter' });
    fireEvent.keyDown(c.q<HTMLElement>('#guard-row-desk') as HTMLElement, {
      key: ' '
    });
    expect(c.onSelect).toHaveBeenCalledTimes(3);
    expect(c.onSelect).toHaveBeenLastCalledWith('desk');
  });

  it('marks the open area selected, and the page yields to the pane below xl', () => {
    const c = mount(desk(), actions(), new Set(), new Map(), 'cms');
    const row = c.q<HTMLElement>('#guard-row-cms') as HTMLElement;
    expect(row.dataset.state).toBe('selected');
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(
      (c.q<HTMLElement>('#guard-row-desk') as HTMLElement).dataset.state
    ).toBeUndefined();
    expect(c.q('aside')?.getAttribute('aria-label')).toBe('Area cms');
    expect(c.q('#pane-title')?.textContent).toBe('cms');
    expect(
      c.q('[data-section="KERNEL RULES"]')?.parentElement?.className
    ).toContain('max-xl:hidden');
    c.q('[data-pane="close"]')?.click();
    expect(c.onClose).toHaveBeenCalled();
  });

  it('draws no pane for an unknown area', () => {
    const c = mount(desk(), actions(), new Set(), new Map(), 'nowhere');
    expect(c.q('aside')).toBeNull();
  });

  it('lists the kernel rules read-only', () => {
    const c = mount(desk());
    const kernel = section(c, 'KERNEL RULES');
    expect(kernel.textContent).toContain('tools/cdwr/agent-queue/guard.jq');
    expect(kernel.textContent).toContain('kernel: the guard');
    expect(kernel.querySelector('button')).toBeNull();
  });

  it('lists the file holds marked file, and the desk holds with who and Remove', () => {
    const c = mount(desk());
    const holds = section(c, 'HOLD RULES');
    expect(holds.textContent).toContain('apps/cms/payload.config.ts');
    expect(holds.textContent).toContain('file');
    expect(holds.textContent).toContain('libs/**');
    expect(holds.textContent).toContain('libs wait');
    expect(holds.textContent).toContain('desk · ');
    expect(holds.textContent).not.toContain('tools/cdwr/agent-queue/guard.jq');
  });

  it('sends hold-remove for a desk hold', () => {
    const c = mount(desk());
    fireEvent.click(c.q('[aria-label="Remove libs/**"]') as HTMLElement);
    expect(c.a.holdRemove).toHaveBeenCalledWith('libs/**');
  });

  it('adds a hold from the form with the trimmed reason', async () => {
    const c = mount(desk());
    fireEvent.change(c.q('[aria-label="Glob to hold"]') as HTMLElement, {
      target: { value: 'apps/desk/**' }
    });
    fireEvent.change(c.q('[aria-label="Reason for the hold"]') as HTMLElement, {
      target: { value: '  desk waits  ' }
    });
    fireEvent.click(c.q('[data-cmd="guard-hold-add"]') as HTMLElement);
    expect(c.a.holdAdd).toHaveBeenCalledWith('apps/desk/**', 'desk waits');
    // A taken request clears the form
    await waitFor(() =>
      expect(
        (c.q('[aria-label="Glob to hold"]') as HTMLInputElement).value
      ).toBe('')
    );
  });

  it('refuses a bad glob or an empty reason on the client', () => {
    const c = mount(desk());
    fireEvent.click(c.q('[data-cmd="guard-hold-add"]') as HTMLElement);
    expect(c.a.holdAdd).not.toHaveBeenCalled();
    expect(c.container.textContent).toContain('Enter a glob.');
    expect(c.container.textContent).toContain('Give a reason.');
    fireEvent.change(c.q('[aria-label="Glob to hold"]') as HTMLElement, {
      target: { value: '/etc/**' }
    });
    fireEvent.change(c.q('[aria-label="Reason for the hold"]') as HTMLElement, {
      target: { value: 'why' }
    });
    fireEvent.click(c.q('[data-cmd="guard-hold-add"]') as HTMLElement);
    expect(c.a.holdAdd).not.toHaveBeenCalled();
    expect(c.container.textContent).toContain('starts without a slash');
  });

  it('shows each area as a table row with its globs and level, defaulting to self-merge', () => {
    const c = mount(desk());
    const cms = c.q('[data-area="cms"]') as HTMLElement;
    expect(cms.tagName).toBe('TR');
    expect(cms.textContent).toContain('apps/cms/**');
    expect(cms.textContent).toContain('Hold');
    expect((c.q('[data-area="desk"]') as HTMLElement).textContent).toContain(
      'Self-merge'
    );
    expect(section(c, 'AREAS').textContent).toContain(
      "Self-merge never releases the file's holds"
    );
    // The level is set in the pane, not in the row
    expect(cms.querySelector('button')).toBeNull();
  });

  it('sends the area toggle from the pane, and nothing for the level it is at', () => {
    const c = mount(desk(), actions(), new Set(), new Map(), 'desk');
    const group = c.q('[aria-label="Level of desk"]') as HTMLElement;
    expect(group.querySelector('[aria-pressed="true"]')?.textContent).toBe(
      'Self-merge'
    );
    const buttons = Array.from(group.querySelectorAll('button'));
    fireEvent.click(buttons[0]);
    expect(c.a.area).not.toHaveBeenCalled();
    fireEvent.click(buttons[1]);
    expect(c.a.area).toHaveBeenCalledWith('desk', 'hold');
  });

  it('shows the pane its globs and its record', () => {
    const s = desk();
    if (s.data.guard)
      s.data.guard.record = [
        { area: 'cms', ...zero, merged: 5, self_merged: 3 }
      ];
    const c = mount(s, actions(), new Set(), new Map(), 'cms');
    expect(c.q('[data-section="globs"]')?.textContent).toContain('apps/cms/**');
    expect(c.q('[data-pane-record="cms"]')?.textContent).toBe(
      '5 merged (3 on its own)'
    );
  });

  it('shows the capabilities by source with the credential', () => {
    const c = mount(desk());
    const caps = section(c, 'CAPABILITIES');
    expect(caps.textContent).toContain('.claude/settings.json');
    expect(caps.textContent).toContain('Bash(git status)');
    expect(caps.textContent).toContain('.github/workflows/ci.yml');
    expect(caps.textContent).toContain('as GITHUB_TOKEN');
    expect(caps.textContent).toContain('contents write');
  });

  it('says not read for null capabilities', () => {
    const c = mount(desk({ capabilities: null }));
    expect(section(c, 'CAPABILITIES').textContent).toContain('not read');
  });

  it('lists the held PRs with their widened list, newest first', () => {
    const c = mount(desk());
    const held = section(c, 'RECENT HELD PRS');
    const rows = Array.from(held.querySelectorAll('[data-held]'));
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('COD-5');
    expect(rows[1].textContent).toContain('COD-3');
    expect(rows[1].textContent).toContain('Add a thing');
    expect(rows[1].textContent).toContain(
      'allow +Bash(rm *) in .claude/settings.json'
    );
    expect(rows[1].querySelector('a[href$="/pull/7"]')?.textContent).toBe('#7');
  });

  it('warns when the config was not read', () => {
    const none = mount(desk());
    expect(none.q('.guard-config-error')).toBeNull();
    const c = mount(desk({ configError: 'the guard config was not read' }));
    expect(c.q('.guard-config-error')?.textContent).toContain(
      'the guard config was not read'
    );
    expect(c.text).toContain('No PR merges on its own until it reads cleanly');
  });

  it('shows the limit and cap steppers and sends through the Agent health actions', () => {
    const c = mount(desk());
    expect(section(c, 'BUDGETS & CAPS').textContent).toContain(
      'Agent PRs in flight'
    );
    fireEvent.click(c.q('[data-step="limit:1"]') as HTMLElement);
    expect(c.a.step).toHaveBeenCalledWith('limit', 1);
    fireEvent.click(c.q('[data-step="cap:5"]') as HTMLElement);
    expect(c.a.step).toHaveBeenCalledWith('cap', 5);
  });

  it('shows the edit controls disabled without a control token', () => {
    const c = mount(desk({}, false));
    expect(c.text).toContain('editing needs a control token');
    expect(
      c.q<HTMLButtonElement>('[aria-label="Remove libs/**"]')?.disabled
    ).toBe(true);
    expect(
      c.q<HTMLButtonElement>('[data-cmd="guard-hold-add"]')?.disabled
    ).toBe(true);
    const open = mount(
      desk({}, false),
      actions(),
      new Set(),
      new Map(),
      'desk'
    );
    const buttons = open.all('[aria-label="Level of desk"] button');
    expect(buttons).toHaveLength(2);
    expect(buttons.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
  });

  it('disables a control with its request in flight and shows a refused note', () => {
    const c = mount(
      desk(),
      actions(),
      new Set(['hold-remove libs/**']),
      new Map([['area cms', 'unknown area']])
    );
    expect(
      c.q<HTMLButtonElement>('[aria-label="Remove libs/**"]')?.disabled
    ).toBe(true);
    expect(c.q('[data-area="cms"] small[role="status"]')?.textContent).toBe(
      'unknown area'
    );
  });

  it('shows each area its record, and other only once it has events', () => {
    const s = desk();
    if (s.data.guard)
      s.data.guard.record = [
        { area: 'cms', ...zero, merged: 5, self_merged: 3, reverts: 1 },
        { area: 'other', ...zero }
      ];
    const c = mount(s);
    expect(c.q('[data-record="cms"]')?.textContent).toBe(
      '5 merged (3 on its own) · 1 revert'
    );
    expect(c.q('[data-record="desk"]')?.textContent).toBe(
      'no agent PRs in 30 days'
    );
    expect(c.q('[data-area="other"]')).toBeNull();

    if (s.data.guard)
      s.data.guard.record[1] = { area: 'other', ...zero, drops: 2 };
    const o = mount(s).q('[data-area="other"]') as HTMLElement;
    expect(o.textContent).toContain('2 drops');
    expect(o.querySelector('button')).toBeNull();
  });

  it('shows no record line before the record is read', () => {
    const c = mount(desk());
    expect(c.q('[data-record]')).toBeNull();
  });

  it('marks a row with an open suggestion, and shows the suggestion in the area pane only', () => {
    const s = desk();
    if (s.data.guard) s.data.guard.suggestions = [suggestion(4)];
    const page = mount(s);
    expect((page.q('[data-area="cms"]') as HTMLElement).textContent).toContain(
      'suggested'
    );
    expect(
      (page.q('[data-area="desk"]') as HTMLElement).textContent
    ).not.toContain('suggested');
    expect(page.q('[data-suggestion]')).toBeNull();
    const c = mount(s, actions(), new Set(), new Map(), 'cms');
    const card = c.q('[data-suggestion="4"]') as HTMLElement;
    expect(card.textContent).toContain('Hold → Self-merge');
    expect(card.textContent).toContain('merged: 12');
    expect(card.textContent).toContain('reverts: 0');
  });

  it('asks in a dialog before it sends Accept, and sends nothing on Cancel', () => {
    const s = desk();
    if (s.data.guard) s.data.guard.suggestions = [suggestion(4)];
    const c = mount(s, actions(), new Set(), new Map(), 'cms');
    expect(c.dialog('')).toBeNull();
    fireEvent.click(c.q('[data-cmd="guard-suggest-accept"]') as HTMLElement);
    expect(c.a.accept).not.toHaveBeenCalled();
    expect(c.dialog('')?.textContent).toContain(
      'cms goes from Hold to Self-merge'
    );
    fireEvent.click(c.dialog('[data-confirm="cancel"]') as HTMLElement);
    expect(c.a.accept).not.toHaveBeenCalled();
    fireEvent.click(c.q('[data-cmd="guard-suggest-accept"]') as HTMLElement);
    fireEvent.click(c.dialog('[data-confirm="accept"]') as HTMLElement);
    expect(c.a.accept).toHaveBeenCalledWith({
      id: 4,
      area: 'cms',
      level: 'self-merge'
    });
  });

  it('asks in a dialog before it sends Decline', () => {
    const s = desk();
    if (s.data.guard) s.data.guard.suggestions = [suggestion(4)];
    const c = mount(s, actions(), new Set(), new Map(), 'cms');
    fireEvent.click(c.q('[data-cmd="guard-suggest-decline"]') as HTMLElement);
    expect(c.a.decline).not.toHaveBeenCalled();
    expect(c.dialog('')?.textContent).toContain(
      'Decline the suggestion for cms'
    );
    fireEvent.click(c.dialog('[data-confirm="decline"]') as HTMLElement);
    expect(c.a.decline).toHaveBeenCalledWith(4);
  });

  it('holds Accept while the area has a request in flight', () => {
    const s = desk();
    if (s.data.guard) s.data.guard.suggestions = [suggestion(4)];
    const c = mount(s, actions(), new Set(['area cms']), new Map(), 'cms');
    expect(
      c.q<HTMLButtonElement>('[data-cmd="guard-suggest-accept"]')?.disabled
    ).toBe(true);
  });

  it('hides a declined suggestion and one accepted after it', () => {
    const s = desk();
    if (s.data.guard) {
      s.data.guard.suggestions = [
        suggestion(1, { declined_at: '2026-10-29T11:00:00', actor: 'desk' }),
        suggestion(2, { area: 'cms', level: 'hold', at: '2026-10-29T08:00:00' })
      ];
    }
    const c = mount(s, actions(), new Set(), new Map(), 'cms');
    expect(c.q('[data-suggestion]')).toBeNull();
    expect(c.text).not.toContain('suggested');
  });

  it('disables the suggestion buttons without a control token, and shows a refused note', () => {
    const s = desk({}, false);
    if (s.data.guard) s.data.guard.suggestions = [suggestion(4)];
    const c = mount(
      s,
      actions(),
      new Set(),
      new Map([['suggest-decline 4', 'unknown kind']]),
      'cms'
    );
    expect(
      c
        .all('[data-suggestion="4"] button')
        .every((b) => (b as HTMLButtonElement).disabled)
    ).toBe(true);
    expect(c.q('[data-suggestion="4"] small[role="status"]')?.textContent).toBe(
      'unknown kind'
    );
  });

  it('reads a view without a guard as not read, and still lists the desk rows', () => {
    const c = mount(desk(null));
    expect(section(c, 'KERNEL RULES').textContent).toContain('not read');
    expect(section(c, 'CAPABILITIES').textContent).toContain('not read');
    expect(section(c, 'HOLD RULES').textContent).toContain('libs/**');
    expect(c.all('[data-area]')).toHaveLength(6);
  });
});
