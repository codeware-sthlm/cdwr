// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import type { ApplyItem } from '../parsers';
import type { DeskState } from '../state';
import {
  NOW,
  activity,
  issue,
  reviewRecord,
  runs,
  ticketDesk,
  view,
  waitsOf
} from '../view/fixtures';
import { waitRows } from '../view/waiting';

import { stubDom } from './dom-stubs';
import { TicketPane, labelTone } from './ticket-pane';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The ticket desk with COD-3 a plan of three steps, the agent's last word, and the controls on */
const desk = (): DeskState => {
  const s = ticketDesk();
  s.controls.target = {
    supabaseUrl: 'https://x.supabase.co',
    controlToken: 't'
  };
  // Its threads resolved, so the PR can merge
  if (s.data.runs)
    s.data.runs = {
      ...s.data.runs,
      watches: (s.data.runs.watches ?? []).map((w) => ({
        ...w,
        watch: Object.fromEntries(
          Object.entries(w.watch).map(([id, e]) => [
            id,
            { ...e, unresolved: 0, threads: 0 }
          ])
        )
      }))
    };
  const d = s.details.get('COD-3');
  if (d)
    s.details.set('COD-3', {
      ...d,
      stepList: [
        { text: 'Parse the rows', mark: 'done' },
        { text: 'Draw the pane', mark: 'now' },
        { text: 'Hand-off: redeploy', mark: 'next' }
      ]
    });
  s.agentNotes.set('COD-3', {
    body: '**Agent: PR ready**\nSteps 1–3 landed.',
    at: '2026-10-29T11:48:00'
  });
  return s;
};

const mount = (s: DeskState = desk(), ticket = 'COD-3') => {
  const on = {
    onClose: vi.fn(),
    onPress: vi.fn(),
    onNote: vi.fn(),
    onActivity: vi.fn(),
    onDismiss: vi.fn(),
    onDrop: vi.fn(),
    onDone: vi.fn(),
    onCopy: vi.fn()
  };
  const utils = render(
    <TicketPane
      m={model(s, NOW)}
      state={s}
      now={NOW}
      ticket={ticket}
      waits={waitsOf(s)}
      {...on}
    />
  );
  return { ...utils, ...on };
};

describe('TicketPane', () => {
  it('names the ticket with its status and PR, and its title', () => {
    mount();
    const pane = screen.getByRole('complementary', { name: 'Ticket COD-3' });
    expect(pane.textContent).toContain('COD-3');
    expect(pane.textContent).toContain('Todo');
    expect(pane.textContent).toContain('#7');
    expect(
      screen.getByRole('heading', { name: 'Title of COD-3' })
    ).not.toBeNull();
  });

  it('says where it stands', () => {
    mount();
    const card = screen
      .getByText('Where it stands')
      .closest('[data-slot="card"]');
    const text = card?.textContent ?? '';
    for (const part of [
      'Waits on',
      'you · Merge',
      'Checks',
      'passing',
      'Copilot',
      'reviewed',
      'Blockers',
      'Session'
    ])
      expect(text).toContain(part);
  });

  it('marks the plan rows done, now and next', () => {
    const { container } = mount();
    expect(screen.getByText('1 of 3')).not.toBeNull();
    expect(
      [...container.querySelectorAll('li[data-mark]')].map((li) => [
        li.getAttribute('data-mark'),
        li.textContent
      ])
    ).toEqual([
      ['done', 'Parse the rows'],
      ['now', 'Draw the panerunning'],
      ['next', 'Hand-off: redeploy']
    ]);
  });

  it('quotes the agent’s latest comment, trimmed, and opens the ticket’s activity', () => {
    const { onActivity } = mount();
    expect(
      screen.getByText('Agent: PR ready Steps 1–3 landed.')
    ).not.toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: /Activity for this ticket/ })
    );
    expect(onActivity).toHaveBeenCalledWith('COD-3');
  });

  it('waits for the comment while it is being read, and says when there is none', () => {
    const s = desk();
    s.agentNotes.delete('COD-3');
    mount(s);
    expect(screen.getByText('Loading…')).not.toBeNull();
    cleanup();
    s.agentNotes.set('COD-3', null);
    mount(s);
    expect(
      screen.getByText('The agent has not commented on this ticket.')
    ).not.toBeNull();
  });

  it('says when the comment could not be read, and reads it again from Retry', () => {
    const s = desk();
    s.agentNotes.delete('COD-3');
    s.errors.set('note:COD-3', { code: 'network', message: 'x' });
    const { onNote } = mount(s);
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(
      screen.getByText("Couldn't read the latest comment.")
    ).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onNote).toHaveBeenCalledWith('COD-3');
  });

  it('leaves the plan out for a ticket without one', () => {
    const s = desk();
    const d = s.details.get('COD-3');
    if (d) s.details.set('COD-3', { ...d, stepList: [] });
    mount(s);
    expect(screen.queryByText('Plan')).toBeNull();
  });

  it('offers the button that settles the ticket, and the rest in a menu', () => {
    const { onPress } = mount();
    const pane = screen.getByRole('complementary');
    fireEvent.click(within(pane).getByRole('button', { name: 'Merge' }));
    expect(onPress).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'merge', ticket: 'COD-3' })
    );
    fireEvent.pointerDown(
      within(pane).getByRole('button', { name: 'More actions for COD-3' }),
      { button: 0, ctrlKey: false }
    );
    fireEvent.keyDown(
      within(pane).getByRole('button', { name: 'More actions for COD-3' }),
      { key: 'Enter' }
    );
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent);
    expect(items).toEqual(
      expect.arrayContaining(['Open PR #7', 'Open in Linear', 'Snooze'])
    );
    expect(items).not.toContain('All details');
    // Snooze comes last, below a rule
    expect(items.at(-1)).toBe('Snooze');
  });

  it('tones a label by its Agent word, blocked as bad and any other muted', () => {
    expect(labelTone('review')).toBe('review');
    expect(labelTone('needs-input')).toBe('warn');
    expect(labelTone('blocked')).toBe('bad');
    expect(labelTone('bug')).toBe('muted');
  });

  it('shows the Linear labels, the gaps and the spend of the ticket', () => {
    mount();
    expect(screen.getByLabelText('Labels').textContent).toBe('review');
    const gaps = screen.getByText('Gaps').closest('[data-slot="card"]');
    expect(gaps?.textContent).toContain('PR is stale. rebase it.');
    const spend = screen.getByText('Spend').closest('[data-slot="card"]');
    expect(spend?.textContent).toContain('$6.00');
    expect(spend?.textContent).toContain('implementing');
  });

  describe('gap dismissals', () => {
    it('dismisses a gap with its id and the note', () => {
      const { onPress, container } = mount();
      fireEvent.change(
        screen.getByLabelText('Note for dismissing COD-3:stale'),
        { target: { value: 'waiting on the deploy' } }
      );
      const dismiss = container.querySelector<HTMLElement>(
        '[data-dismiss-gap="COD-3:stale"]'
      );
      if (dismiss) fireEvent.click(dismiss);
      expect(onPress).toHaveBeenCalledWith({
        kind: 'gap-dismiss',
        gap: 'COD-3:stale',
        note: 'waiting on the deploy'
      });
    });

    it('has no Dismiss without the controls', () => {
      const s = desk();
      s.controls.target = null;
      const { container } = mount(s);
      expect(container.querySelector('[data-dismiss-gap]')).toBeNull();
    });

    it('folds a dismissed gap away from the open ones, with its note and Restore', () => {
      const s = desk();
      s.data.gapDismissals = [
        {
          gap_id: 'COD-3:stale',
          at: NOW.toISOString(),
          actor: 'desk',
          note: 'waiting on the deploy'
        }
      ];
      const { container, onPress } = mount(s);
      expect(container.querySelector('[data-dismiss-gap]')).toBeNull();
      expect(screen.queryByText('PR is stale. rebase it.')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Dismissed \(1\)/ }));
      const item = container.querySelector(
        '[data-dismissed-gap="COD-3:stale"]'
      );
      expect(item?.textContent).toContain('PR is stale');
      expect(item?.textContent).toContain('waiting on the deploy');
      const restore = container.querySelector<HTMLElement>(
        '[data-restore-gap="COD-3:stale"]'
      );
      if (restore) fireEvent.click(restore);
      expect(onPress).toHaveBeenCalledWith({
        kind: 'gap-restore',
        gap: 'COD-3:stale'
      });
    });
  });

  it("shows a gap's fix command with a Copy button", () => {
    const s = desk();
    s.data.runs = runs(
      view({
        audit: [
          {
            id: 'COD-3:stale-claim',
            ticket: 'COD-3',
            kind: 'stale-claim',
            what: 'COD-3 has a stale claim',
            fix: 'Start `cdwr agent attend COD-3`'
          }
        ]
      })
    );
    const { onCopy } = mount(s);
    const code = screen.getByText('cdwr agent attend COD-3');
    fireEvent.click(
      screen.getByRole('button', { name: 'Copy cdwr agent attend COD-3' })
    );
    expect(onCopy).toHaveBeenCalledWith('cdwr agent attend COD-3', code);
  });

  it('lists the candidates to check apart from the gaps', () => {
    const s = desk();
    s.data.runs = runs(
      view({
        audit: [
          {
            id: 'g2',
            ticket: 'COD-3',
            kind: 'untouched',
            what: 'COD-3 has not moved',
            fix: 'Check it',
            candidate: true
          }
        ]
      })
    );
    mount(s);
    const card = screen
      .getByText('Candidates to check')
      .closest('[data-slot="card"]');
    expect(card?.textContent).toContain('COD-3 has not moved. Check it.');
    expect(screen.queryByText('Gaps')).toBeNull();
  });

  describe('AI review', () => {
    const reviewed = (): DeskState => {
      const s = desk();
      s.data.reviews = reviewRecord();
      return s;
    };

    it('lists the open findings of the ticket', () => {
      mount(reviewed());
      const card = screen.getByText('AI review').closest('[data-slot="card"]');
      expect(card?.textContent).toContain('AI · thin plan');
      expect(card?.textContent).toContain('Add steps');
    });

    it('dismisses with the finding id and the note', () => {
      const { onDismiss } = mount(reviewed());
      fireEvent.change(
        screen.getByLabelText('Note for dismissing thin-plan:COD-3:1b2c3d4e'),
        { target: { value: 'not a problem' } }
      );
      fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0]);
      expect(onDismiss).toHaveBeenCalledWith(
        'thin-plan:COD-3:1b2c3d4e',
        'not a problem'
      );
    });

    it('dismisses without a note, and has no button without the controls', () => {
      const { onDismiss } = mount(reviewed());
      fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0]);
      expect(onDismiss).toHaveBeenCalledWith('thin-plan:COD-3:1b2c3d4e', '');
      cleanup();
      const s = reviewed();
      s.controls.target = null;
      mount(s);
      expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    });

    it('leaves the card out without findings', () => {
      mount();
      expect(screen.queryByText('AI review')).toBeNull();
    });
  });

  describe('Before the merge', () => {
    const withBefore = (before: string[]) => {
      const s = desk();
      const m = model(s, NOW);
      const withSteps = { ...m, prs: m.prs.map((p) => ({ ...p, before })) };
      render(
        <TicketPane
          m={withSteps}
          state={s}
          now={NOW}
          ticket="COD-3"
          waits={waitRows(withSteps, s.details, NOW)}
          onClose={vi.fn()}
          onPress={vi.fn()}
          onNote={vi.fn()}
          onActivity={vi.fn()}
          onDismiss={vi.fn()}
          onDrop={vi.fn()}
          onDone={vi.fn()}
        />
      );
    };

    it('lists the steps due before the merge', () => {
      withBefore(['set the secret']);
      expect(screen.getByText('Before the merge')).toBeTruthy();
      expect(screen.getByText('set the secret')).toBeTruthy();
    });

    it('has no section without them', () => {
      withBefore([]);
      expect(screen.queryByText('Before the merge')).toBeNull();
    });

    it('offers Done alone, and says it lets the PR merge on its own before it sends', () => {
      const onDone = vi.fn();
      const s = desk();
      const m = model(s, NOW);
      const withSteps = {
        ...m,
        prs: m.prs.map((p) => ({ ...p, before: ['set the secret'] }))
      };
      render(
        <TicketPane
          m={withSteps}
          state={s}
          now={NOW}
          ticket="COD-3"
          waits={waitRows(withSteps, s.details, NOW)}
          onClose={vi.fn()}
          onPress={vi.fn()}
          onNote={vi.fn()}
          onActivity={vi.fn()}
          onDismiss={vi.fn()}
          onDrop={vi.fn()}
          onDone={onDone}
        />
      );
      expect(screen.queryByRole('button', { name: /^Drop / })).toBeNull();
      fireEvent.click(
        screen.getByRole('button', { name: 'Done set the secret' })
      );
      expect(onDone).not.toHaveBeenCalled();
      expect(
        screen.getByText('Ticking this lets the PR merge on its own.')
      ).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onDone).not.toHaveBeenCalled();
      fireEvent.click(
        screen.getByRole('button', { name: 'Done set the secret' })
      );
      fireEvent.click(
        screen.getByRole('button', { name: 'Confirm done set the secret' })
      );
      expect(onDone).toHaveBeenCalledWith('COD-3', 'set the secret', 'before');
    });

    it('offers Done on a Done ticket whose PR is still open', () => {
      const s = desk();
      s.data.closed = [
        ...(s.data.closed ?? []),
        issue('COD-3', {
          status: 'Done',
          statusType: 'completed',
          completedAt: '2026-10-28T10:00:00'
        })
      ];
      const m = model(s, NOW);
      const withSteps = {
        ...m,
        prs: m.prs.map((p) => ({ ...p, before: ['set the secret'] }))
      };
      render(
        <TicketPane
          m={withSteps}
          state={s}
          now={NOW}
          ticket="COD-3"
          waits={waitRows(withSteps, s.details, NOW)}
          onClose={vi.fn()}
          onPress={vi.fn()}
          onNote={vi.fn()}
          onActivity={vi.fn()}
          onDismiss={vi.fn()}
          onDrop={vi.fn()}
          onDone={vi.fn()}
        />
      );
      expect(
        screen.getByRole('button', { name: 'Done set the secret' })
      ).toBeTruthy();
    });

    it.each(['merged', 'closed'])(
      'offers no Done once the PR is %s',
      (prState) => {
        const s = desk();
        if (s.data.runs)
          s.data.runs = {
            ...s.data.runs,
            watches: (s.data.runs.watches ?? []).map((w) => ({
              ...w,
              watch: Object.fromEntries(
                Object.entries(w.watch).map(([id, e]) => [
                  id,
                  { ...e, state: prState }
                ])
              )
            }))
          };
        const m = model(s, NOW);
        const withSteps = {
          ...m,
          prs: m.prs.map((p) => ({ ...p, before: ['set the secret'] }))
        };
        render(
          <TicketPane
            m={withSteps}
            state={s}
            now={NOW}
            ticket="COD-3"
            waits={waitRows(withSteps, s.details, NOW)}
            onClose={vi.fn()}
            onPress={vi.fn()}
            onNote={vi.fn()}
            onActivity={vi.fn()}
            onDismiss={vi.fn()}
            onDrop={vi.fn()}
            onDone={vi.fn()}
          />
        );
        expect(screen.getByText('set the secret')).toBeTruthy();
        expect(screen.queryByRole('button', { name: /^Done / })).toBeNull();
      }
    );
  });

  describe('Hand-offs and the Apply list', () => {
    const REFUSED = 'agent-deploy · refused: no self-deploy within 3 hours';
    const apply = (text: string, over: Partial<ApplyItem> = {}): ApplyItem => {
      const spec = text.split(' · ')[0];
      const tokens = spec.split(' ');
      return {
        text,
        spec,
        kind: tokens[0],
        args: tokens.slice(1),
        afterDeploy: false,
        checked: false,
        dropped: false,
        outcome: null,
        ...over
      };
    };

    /** COD-5 with a hand-off and an apply list, Done or not, the controls on */
    const merged = (done = true): DeskState => {
      const s = desk();
      s.data.closed = [
        ...(s.data.closed ?? []),
        issue('COD-5', {
          status: done ? 'Done' : 'In Review',
          statusType: done ? 'completed' : 'started',
          completedAt: done ? '2026-10-28T10:00:00' : null
        })
      ];
      s.liveHandoffs.set('COD-5', ['check it']);
      s.liveApply.set('COD-5', [
        apply(REFUSED, { outcome: 'refused: no self-deploy within 3 hours' }),
        apply('restart cdwr-cms'),
        apply('restart cdwr-web', { checked: true }),
        apply('restart cdwr-old', { dropped: true })
      ]);
      return s;
    };

    it('shows each apply line in its state', () => {
      mount(merged(), 'COD-5');
      const card = screen
        .getByText('Apply list')
        .closest('[data-slot="card"]') as HTMLElement;
      const rows = [...card.querySelectorAll('li')].map(
        (li) => li.textContent ?? ''
      );
      expect(rows.some((r) => r.startsWith('agent-deployrefused'))).toBe(true);
      expect(rows).toContain('restart cdwr-cmspending');
      expect(rows).toContain('restart cdwr-webapplied');
      expect(rows).toContain('restart cdwr-olddropped');
      expect(card.textContent).toContain(
        'Refused items are never retried: drop it, or do it by hand: cdwr agent deploy --host agent-host'
      );
    });

    it('drops an open apply line with the reason', () => {
      const { onDrop } = mount(merged(), 'COD-5');
      // The pending line is still applied from the merge snapshot: only the refused one drops
      expect(document.querySelectorAll('[data-drop]')).toHaveLength(2);
      fireEvent.change(
        screen.getByLabelText(`Reason for dropping ${REFUSED}`),
        { target: { value: ' done by hand ' } }
      );
      fireEvent.click(screen.getByRole('button', { name: `Drop ${REFUSED}` }));
      expect(onDrop).toHaveBeenCalledWith('COD-5', REFUSED, ' done by hand ');
    });

    it('drops a hand-off without a reason', () => {
      const { onDrop } = mount(merged(), 'COD-5');
      const card = screen
        .getByText('Hand-offs')
        .closest('[data-slot="card"]') as HTMLElement;
      expect(card.textContent).toContain('check it');
      fireEvent.click(
        within(card).getByRole('button', { name: 'Drop check it' })
      );
      expect(onDrop).toHaveBeenCalledWith('COD-5', 'check it', '');
    });

    it('ticks a hand-off done, and offers Done on no apply line', () => {
      const { onDone } = mount(merged(), 'COD-5');
      expect(document.querySelectorAll('[data-done]')).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: 'Done check it' }));
      expect(onDone).toHaveBeenCalledWith('COD-5', 'check it', 'handoff');
    });

    describe('Done in its states', () => {
      const withCommand = (
        status: 'pending' | 'applied' | 'refused',
        note: string | null = null
      ): DeskState => {
        const s = merged();
        const at = new Date(NOW.getTime() - 60_000).toISOString();
        s.data.deskCommands = [
          {
            id: 9,
            at,
            host: 'nuc',
            kind: 'done',
            args: { ticket: 'COD-5', item: 'check it', section: 'handoff' },
            actor: 'desk',
            status,
            applied_at: status === 'pending' ? null : at,
            note
          }
        ];
        return s;
      };

      it('is busy while the command is pending', () => {
        mount(withCommand('pending'), 'COD-5');
        const button = screen.getByRole('button', { name: 'Done check it' });
        expect(button.textContent).toBe('Ticking…');
        expect((button as HTMLButtonElement).disabled).toBe(true);
      });

      it('says done once applied, with no buttons left on the line', () => {
        mount(withCommand('applied'), 'COD-5');
        expect(
          screen.queryByRole('button', { name: 'Done check it' })
        ).toBeNull();
        expect(
          screen.queryByRole('button', { name: 'Drop check it' })
        ).toBeNull();
        expect(
          within(
            screen
              .getByText('Hand-offs')
              .closest('[data-slot="card"]') as HTMLElement
          ).getByText('done')
        ).toBeTruthy();
      });

      it("shows the scheduler's refusal beside the buttons", () => {
        mount(
          withCommand(
            'refused',
            'not a hand-off: the scheduler applies Apply list items'
          ),
          'COD-5'
        );
        expect(
          screen.getByText(
            'not a hand-off: the scheduler applies Apply list items'
          )
        ).toBeTruthy();
        expect(
          screen.getByRole('button', { name: 'Done check it' })
        ).toBeTruthy();
      });
    });

    it('offers no Drop on a ticket that is not Done, or without the controls', () => {
      mount(merged(false), 'COD-5');
      expect(
        screen.queryByRole('button', { name: `Drop ${REFUSED}` })
      ).toBeNull();
      cleanup();
      const s = merged();
      s.controls.target = null;
      mount(s, 'COD-5');
      expect(document.querySelectorAll('[data-drop]')).toHaveLength(0);
    });
  });

  describe('Relatives and History', () => {
    const card = (title: string) =>
      screen
        .getByRole('button', { name: title })
        .closest('[data-slot="card"]') as HTMLElement;

    it('names the parent and the siblings, each opening its own pane', () => {
      const { onPress } = mount();
      const relatives = card('Relatives');
      expect(
        within(relatives).getByRole('list', { name: 'Parent' }).textContent
      ).toBe('COD-10The rootin progress');
      expect(
        within(relatives).getByRole('list', { name: 'Siblings' }).textContent
      ).toBe('COD-11The siblingtodo');
      fireEvent.click(
        within(relatives).getByRole('button', { name: /COD-11/ })
      );
      expect(onPress).toHaveBeenCalledWith({
        kind: 'ticket',
        ticket: 'COD-11'
      });
    });

    it('names the sub-issues of a parent', () => {
      mount(desk(), 'COD-10');
      const list = within(card('Relatives')).getByRole('list', {
        name: 'Sub-issues'
      });
      expect(within(list).getAllByRole('button')).toHaveLength(2);
      expect(screen.queryByRole('list', { name: 'Parent' })).toBeNull();
    });

    it('lists the history newest first with its source, and the Activity link under it', () => {
      const { onActivity } = mount();
      const history = card('History');
      const rows = [
        ...within(history)
          .getByRole('list', { name: 'History' })
          .querySelectorAll('li')
      ].map((li) => li.textContent ?? '');
      expect(rows).toHaveLength(10);
      expect(rows[0]).toContain('change 11');
      expect(rows[0]).toContain('Linear');
      expect(rows.some((r) => r.includes('PR 7') && r.endsWith('GitHub'))).toBe(
        true
      );
      fireEvent.click(
        within(history).getByRole('button', {
          name: /Activity for this ticket/
        })
      );
      expect(onActivity).toHaveBeenCalledWith('COD-3');
    });

    it('collapses a section from its title', () => {
      mount();
      const trigger = screen.getByRole('button', { name: 'History' });
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      fireEvent.click(trigger);
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(screen.queryByRole('list', { name: 'History' })).toBeNull();
      // The Activity link stays below a folded History
      expect(
        screen.getByRole('button', { name: /Activity for this ticket/ })
      ).not.toBeNull();
      fireEvent.click(trigger);
      expect(screen.getByRole('list', { name: 'History' })).not.toBeNull();
    });

    it('keeps a dismiss note typed in a folded AI review', () => {
      const s = desk();
      s.data.reviews = reviewRecord();
      mount(s);
      const note = 'Note for dismissing thin-plan:COD-3:1b2c3d4e';
      fireEvent.change(screen.getByLabelText(note), {
        target: { value: 'half typed' }
      });
      const trigger = screen.getByRole('button', { name: 'AI review' });
      fireEvent.click(trigger);
      fireEvent.click(trigger);
      expect((screen.getByLabelText(note) as HTMLInputElement).value).toBe(
        'half typed'
      );
    });

    it('opens every card again on another ticket', () => {
      const s = desk();
      const props = {
        m: model(s, NOW),
        state: s,
        now: NOW,
        waits: waitsOf(s),
        onClose: vi.fn(),
        onPress: vi.fn(),
        onNote: vi.fn(),
        onActivity: vi.fn(),
        onDismiss: vi.fn(),
        onDrop: vi.fn(),
        onDone: vi.fn(),
        onCopy: vi.fn()
      };
      const { rerender } = render(<TicketPane {...props} ticket="COD-3" />);
      fireEvent.click(screen.getByRole('button', { name: 'Relatives' }));
      rerender(<TicketPane {...props} ticket="COD-10" />);
      expect(
        screen
          .getByRole('button', { name: 'Relatives' })
          .getAttribute('aria-expanded')
      ).toBe('true');
    });

    it('keeps the plan and where it stands open, with no chevron', () => {
      mount();
      expect(
        screen.queryByRole('button', { name: 'Where it stands' })
      ).toBeNull();
      expect(screen.queryByRole('button', { name: 'Plan' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Spend' })).not.toBeNull();
    });

    it('leaves both out without data, and keeps the Activity link', () => {
      const s = desk();
      s.data.activity = { ...activity, rows: [] };
      const { onActivity } = mount(s, 'COD-4');
      expect(screen.queryByRole('button', { name: 'Relatives' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'History' })).toBeNull();
      fireEvent.click(
        screen.getByRole('button', { name: /Activity for this ticket/ })
      );
      expect(onActivity).toHaveBeenCalledWith('COD-4');
    });
  });

  it('has no button of its own for a ticket nothing waits on', () => {
    const { onClose } = mount(desk(), 'COD-1');
    const pane = screen.getByRole('complementary', { name: 'Ticket COD-1' });
    expect(within(pane).queryByRole('button', { name: 'Merge' })).toBeNull();
    expect(
      within(pane).getByRole('button', { name: 'More actions for COD-1' })
    ).not.toBeNull();
    fireEvent.click(within(pane).getByRole('button', { name: 'Close pane' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes from the back button too', () => {
    const { onClose } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe('Where it is live', () => {
    const live = {
      at: '2026-10-29T11:55:00',
      done: false,
      targets: [
        {
          target: 'cdwr-cms',
          kind: 'fly',
          sha: 'abcdef0123456',
          state: 'live',
          reason: null,
          run: 'https://github.com/o/r/actions/runs/9'
        },
        {
          target: 'agent-image',
          kind: 'agent-image',
          sha: null,
          state: 'deploying',
          reason: 'image build running',
          run: null
        },
        {
          target: 'cdwr-desk',
          kind: 'desk-image',
          sha: null,
          state: 'not affected',
          reason: null,
          run: null
        }
      ]
    };

    /** COD-3's watch entry with `state` and `live`, in place of the open one */
    const watched = (state: string, withLive: boolean): DeskState => {
      const s = desk();
      if (s.data.runs)
        s.data.runs = {
          ...s.data.runs,
          watches: (s.data.runs.watches ?? []).map((w) => ({
            ...w,
            watch: Object.fromEntries(
              Object.entries(w.watch).map(([id, e]) => [
                id,
                { ...e, state, ...(withLive ? { live } : {}) }
              ])
            )
          }))
        };
      return s;
    };

    it('shows a row per target with its badge, short sha, reason and run', () => {
      mount(watched('merged', true));
      const card = screen
        .getByText('Where it is live')
        .closest('[data-slot="card"]') as HTMLElement;
      const rows = [...card.querySelectorAll('li')].map(
        (li) => li.textContent ?? ''
      );
      expect(rows).toEqual([
        'cdwr-cmsliveabcdef0run',
        'agent-imagedeployingimage build running',
        'cdwr-desknot affected'
      ]);
      expect(
        within(card).getByRole('link', { name: 'run' }).getAttribute('href')
      ).toBe('https://github.com/o/r/actions/runs/9');
      expect(card.textContent).toContain('read 5 min ago');
    });

    it.each([
      ['an open entry', 'open', true],
      ['a merged entry without live', 'merged', false]
    ])('shows nothing for %s', (_name, state, withLive) => {
      mount(watched(state, withLive));
      expect(screen.queryByText('Where it is live')).toBeNull();
    });
  });

  it('says the desk holds nothing for a ticket it does not know', () => {
    mount(desk(), 'COD-999');
    expect(
      screen.getByText('The desk holds nothing more for this ticket.')
    ).not.toBeNull();
    expect(screen.queryByText('Plan')).toBeNull();
  });
});
