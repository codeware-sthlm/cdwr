// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChatThreadRow } from '../../supabase';
import { model } from '../model';
import { type DeskState, createState } from '../state';
import { NOW, filled, sentryIssue, sentryReport } from '../view/fixtures';

import { SentryPage } from './sentry';

afterEach(cleanup);

const mount = (
  s: DeskState,
  selected: string | null = null,
  pane = false,
  threads: ChatThreadRow[] = []
) => {
  const onSelect = vi.fn();
  const onPress = vi.fn();
  const { container } = render(
    <SentryPage
      m={model(s, NOW)}
      state={s}
      now={NOW.getTime()}
      selected={selected}
      onSelect={onSelect}
      pane={pane ? <aside aria-label="Pane">pane</aside> : null}
      threads={threads}
      onPress={onPress}
    />
  );
  return { container, onSelect, onPress };
};

const thread = (
  id: string,
  title: string,
  at: string,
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

/** A desk whose open tickets are the given sentry tickets */
const desk = (...read: [string, ReturnType<typeof sentryReport>][]) => {
  const s = createState();
  s.data.buckets.set(
    'unstarted',
    read.map(([id], i) => sentryIssue(id, `CMS-${i + 1}`))
  );
  for (const [id, report] of read) {
    s.details.set(id, {
      steps: 0,
      done: 0,
      next: null,
      idea: null,
      sentry: report,
      blockedBy: [],
      pr: null,
      prAt: null
    });
  }
  return s;
};

const column = (container: HTMLElement, name: string) =>
  container.querySelector(`[data-column="${name}"]`) as HTMLElement;

const cards = (el: Element | null) =>
  [...(el?.querySelectorAll('[id^="sentry-row-"]') ?? [])].map((c) => c.id);

const count = (el: Element | null) =>
  el?.querySelector('h3 [data-slot="badge"]')?.textContent;

describe('SentryPage', () => {
  describe('Ask', () => {
    const ask = (container: HTMLElement, shortId: string) =>
      container.querySelector(
        `button[aria-label="Ask about ${shortId}"]`
      ) as HTMLButtonElement;

    it('starts a thread about the short id and what fails, without selecting the card', () => {
      const { container, onPress, onSelect } = mount(
        desk(['COD-1', sentryReport()])
      );
      expect(container.querySelector('.threads')).toBeNull();
      fireEvent.click(ask(container, 'CMS-1'));
      expect(onPress).toHaveBeenCalledWith({
        kind: 'ask',
        text: 'Question about CMS-1 "page query fails": '
      });
      expect(onSelect).not.toHaveBeenCalled();
    });

    it('counts the card’s threads and resumes the newest open one', () => {
      const { container, onPress } = mount(
        desk(['COD-1', sentryReport()]),
        null,
        false,
        [
          thread('a', 'Question about CMS-1 "x"', '2026-10-29T08:00:00Z'),
          thread('b', 'Question about CMS-1 "y"', '2026-10-29T09:00:00Z'),
          thread(
            'c',
            'Question about CMS-1 "z"',
            '2026-10-29T10:00:00Z',
            'closed'
          ),
          // CMS-10 is another card's id
          thread('d', 'Question about CMS-10 "w"', '2026-10-29T11:00:00Z')
        ]
      );
      expect(container.querySelector('.threads')?.textContent).toBe(
        '3 threads'
      );
      fireEvent.click(ask(container, 'CMS-1'));
      expect(onPress).toHaveBeenCalledWith({
        kind: 'chat-thread',
        thread: 'b'
      });
    });

    it('starts a new thread when every thread of the card is closed', () => {
      const { container, onPress } = mount(
        desk(['COD-1', sentryReport()]),
        null,
        false,
        [
          thread(
            'a',
            'Question about CMS-1 "x"',
            '2026-10-29T08:00:00Z',
            'closed'
          )
        ]
      );
      expect(container.querySelector('.threads')?.textContent).toBe('1 thread');
      fireEvent.click(ask(container, 'CMS-1'));
      expect(onPress).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'ask' })
      );
    });
  });

  it('shows an empty state without a sentry ticket', () => {
    const { container } = mount(filled());
    expect(container.querySelector('[data-board]')).toBeNull();
    expect(container.textContent).toContain('No Sentry tickets');
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it('shows Loading… and no empty state before the runs are read', () => {
    const { container } = mount(createState());
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      'Loading…'
    );
    expect(container.textContent).not.toContain('No Sentry tickets');
  });

  it('draws a column per verdict, with its count', () => {
    const { container } = mount(
      desk(
        ['COD-1', sentryReport()],
        ['COD-2', sentryReport({ verdict: 'transient' })],
        ['COD-3', sentryReport({ verdict: 'transient' })]
      )
    );
    expect(
      [...container.querySelectorAll('[data-column]')].map((c) =>
        c.getAttribute('aria-label')
      )
    ).toEqual(['Bug', 'Transient', 'Noise']);
    expect(cards(column(container, 'bug'))).toEqual(['sentry-row-COD-1']);
    expect(cards(column(container, 'transient'))).toEqual([
      'sentry-row-COD-2',
      'sentry-row-COD-3'
    ]);
    expect(count(column(container, 'bug'))).toBe('1');
    expect(count(column(container, 'transient'))).toBe('2');
    expect(count(column(container, 'noise'))).toBe('0');
    expect(column(container, 'noise').textContent).toContain('No noise');
  });

  it('puts an unread ticket and one not read yet in Bug, each with a badge', () => {
    const s = desk(['COD-1', sentryReport({ verdict: null })]);
    s.data.buckets.set('unstarted', [
      sentryIssue('COD-1', 'CMS-1'),
      sentryIssue('COD-2', 'CMS-2')
    ]);
    const { container } = mount(s);
    const bug = column(container, 'bug');
    expect(cards(bug)).toEqual(['sentry-row-COD-1', 'sentry-row-COD-2']);
    expect(bug.querySelector('#sentry-row-COD-1 .badge')?.textContent).toBe(
      'unread'
    );
    expect(bug.querySelector('#sentry-row-COD-2 .badge')?.textContent).toBe(
      'not read'
    );
    expect(bug.querySelector('#sentry-row-COD-2 .todo')?.textContent).toBe(
      'Reading the ticket…'
    );
  });

  it('shows no badge on a bug', () => {
    const { container } = mount(desk(['COD-1', sentryReport()]));
    expect(container.querySelector('#sentry-row-COD-1 .badge')).toBeNull();
  });

  it('shows the short id, what fails, tenant, release and todo of a card', () => {
    const card = mount(desk(['COD-1', sentryReport()])).container.querySelector(
      '#sentry-row-COD-1'
    );
    expect(card?.querySelector('.short-id')?.textContent).toBe('CMS-1');
    expect(card?.querySelector('.tenant')?.textContent).toBe('acme');
    expect(card?.querySelector('.release')?.textContent).toBe('cdwr-cms@1.2.3');
    expect(card?.querySelector('.what')?.textContent).toBe('page query fails');
    expect(card?.querySelector('.todo')?.textContent).toBe(
      'Ready it (agent:ready) or cancel it'
    );
  });

  it('folds Noise behind its summary, and opens it on a click', () => {
    const { container } = mount(
      desk(
        ['COD-1', sentryReport({ verdict: 'noise' })],
        ['COD-2', sentryReport({ verdict: 'noise' })]
      )
    );
    const noise = column(container, 'noise');
    const toggle = noise.querySelector('button') as HTMLElement;
    expect(toggle.textContent).toBe('2 to resolve in Sentry');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(count(noise)).toBe('2');
    expect(cards(noise)).toEqual([]);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(cards(noise)).toEqual(['sentry-row-COD-1', 'sentry-row-COD-2']);
    fireEvent.click(toggle);
    expect(cards(noise)).toEqual([]);
  });

  it('opens Noise when the selected ticket is noise', () => {
    const { container } = mount(
      desk(['COD-1', sentryReport({ verdict: 'noise' })]),
      'COD-1',
      true
    );
    const noise = column(container, 'noise');
    const toggle = noise.querySelector('button') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.disabled).toBe(true);
    fireEvent.click(toggle);
    expect(cards(noise)).toEqual(['sentry-row-COD-1']);
  });

  it('keeps Noise open when the pane of its selected ticket closes', () => {
    const s = desk(['COD-1', sentryReport({ verdict: 'noise' })]);
    const m = model(s, NOW);
    const page = (selected: string | null) => (
      <SentryPage
        m={m}
        state={s}
        now={NOW.getTime()}
        selected={selected}
        onSelect={vi.fn()}
        pane={selected ? <aside aria-label="Pane">pane</aside> : null}
        threads={[]}
        onPress={vi.fn()}
      />
    );
    const { container, rerender } = render(page(null));
    expect(cards(column(container, 'noise'))).toEqual([]);
    rerender(page('COD-1'));
    expect(cards(column(container, 'noise'))).toEqual(['sentry-row-COD-1']);
    rerender(page(null));
    expect(cards(column(container, 'noise'))).toEqual(['sentry-row-COD-1']);
  });

  it('names a card by its ticket and short id', () => {
    const card = mount(desk(['COD-1', sentryReport()])).container.querySelector(
      '#sentry-row-COD-1'
    );
    expect(card?.getAttribute('role')).toBe('group');
    expect(card?.getAttribute('aria-label')).toBe('COD-1 CMS-1');
  });

  it('links to the ticket and to Sentry in new tabs, without opening the pane', () => {
    const { container, onSelect } = mount(desk(['COD-1', sentryReport()]));
    const links = Array.from(container.querySelectorAll('#sentry-row-COD-1 a'));
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['COD-1', 'https://linear.app/codeware/issue/COD-1'],
      ['Sentry', 'https://codeware.sentry.io/issues/123/']
    ]);
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      fireEvent.click(a);
    }
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('lets a click on a link reach the document, for the desk app to open it', () => {
    const { container } = mount(desk(['COD-1', sentryReport()]));
    const seen = vi.fn();
    document.addEventListener('click', seen);
    try {
      for (const a of container.querySelectorAll('#sentry-row-COD-1 a')) {
        fireEvent.click(a);
      }
    } finally {
      document.removeEventListener('click', seen);
    }
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('shows a dash for what a card lacks, and no Sentry link', () => {
    const card = mount(
      desk([
        'COD-1',
        sentryReport({ verdict: null, release: null, tenant: null, url: null })
      ])
    ).container.querySelector('#sentry-row-COD-1');
    expect(card?.querySelector('.tenant')?.textContent).toBe('–');
    expect(card?.querySelector('.release')?.textContent).toBe('–');
    expect(card?.querySelectorAll('a')).toHaveLength(1);
  });

  it('opens the pane of a card on click, Enter and Space', () => {
    const { container, onSelect } = mount(desk(['COD-1', sentryReport()]));
    const card = container.querySelector('#sentry-row-COD-1') as HTMLElement;
    expect(card.tabIndex).toBe(0);
    fireEvent.click(card);
    fireEvent.keyDown(card, { key: 'Enter' });
    fireEvent.keyDown(card, { key: ' ' });
    expect(onSelect.mock.calls).toEqual([['COD-1'], ['COD-1'], ['COD-1']]);
  });

  describe('decisions', () => {
    /** A desk with the controls on, which `filled` gives the runs for */
    const live = (...read: [string, ReturnType<typeof sentryReport>][]) => {
      const s = desk(...read);
      s.data.runs = filled().data.runs;
      s.controls.target = {
        supabaseUrl: 'https://x.supabase.co',
        controlToken: 't'
      };
      return s;
    };

    const labels = (el: Element | null) =>
      [...(el?.querySelectorAll('.decisions button') ?? [])].map(
        (b) => b.textContent
      );

    const button = (container: HTMLElement, id: string, cls: string) =>
      container.querySelector(
        `#sentry-row-${id} button.${cls}`
      ) as HTMLButtonElement;

    it('puts Fix, Snooze and Dismiss on a bug and Dismiss alone on the rest', () => {
      const { container } = mount(
        live(
          ['COD-1', sentryReport()],
          ['COD-2', sentryReport({ verdict: 'transient' })],
          ['COD-3', sentryReport({ verdict: 'noise' })]
        ),
        'COD-3',
        true
      );
      expect(labels(container.querySelector('#sentry-row-COD-1'))).toEqual([
        'Fix',
        'Snooze',
        'Dismiss'
      ]);
      expect(labels(container.querySelector('#sentry-row-COD-2'))).toEqual([
        'Dismiss'
      ]);
      expect(labels(container.querySelector('#sentry-row-COD-3'))).toEqual([
        'Dismiss'
      ]);
      expect(container.querySelectorAll('button.ask')).toHaveLength(3);
    });

    it('shows no decision buttons without desk controls', () => {
      const { container } = mount(desk(['COD-1', sentryReport()]));
      expect(container.querySelector('.decisions')).toBeNull();
      expect(container.querySelector('button.ask')).not.toBeNull();
    });

    it('shows queued, or the agent state, in place of the buttons', () => {
      const s = live(['COD-1', sentryReport()], ['COD-2', sentryReport()]);
      s.data.buckets.set('unstarted', [
        sentryIssue('COD-1', 'CMS-1', { labels: ['sentry', 'agent:ready'] }),
        sentryIssue('COD-2', 'CMS-2', { labels: ['sentry', 'agent:working'] })
      ]);
      const { container } = mount(s);
      expect(
        container.querySelector('#sentry-row-COD-1 .queued')?.textContent
      ).toBe('queued');
      expect(
        container.querySelector('#sentry-row-COD-2 .queued')?.textContent
      ).toBe('working');
      expect(container.querySelector('.decisions')).toBeNull();
    });

    it('presses a Fix as a label, and reads Confirm fix once asked', () => {
      const s = live(['COD-1', sentryReport()]);
      const { container, onPress, onSelect } = mount(s);
      fireEvent.click(button(container, 'COD-1', 'fix'));
      expect(onPress).toHaveBeenCalledWith({ kind: 'label', ticket: 'COD-1' });
      expect(onSelect).not.toHaveBeenCalled();
      cleanup();
      s.controls.labelConfirm.set('COD-1', NOW.getTime());
      expect(button(mount(s).container, 'COD-1', 'fix').textContent).toBe(
        'Confirm fix'
      );
    });

    it('presses a Snooze as a sentry snooze', () => {
      const { container, onPress } = mount(live(['COD-1', sentryReport()]));
      fireEvent.click(button(container, 'COD-1', 'snooze'));
      expect(onPress).toHaveBeenCalledWith({
        kind: 'sentry-snooze',
        ticket: 'COD-1'
      });
    });

    it('opens the reasons on Dismiss, and a reason presses the dismissal', () => {
      const { container, onPress } = mount(live(['COD-1', sentryReport()]));
      expect(container.querySelector('.reasons')).toBeNull();
      fireEvent.click(button(container, 'COD-1', 'dismiss'));
      const reasons = container.querySelector('.reasons') as HTMLElement;
      expect(
        [...reasons.querySelectorAll('button')].map((b) => b.textContent)
      ).toEqual(['expected', "won't fix", 'not a bug']);
      fireEvent.click(reasons.querySelectorAll('button')[1]);
      expect(onPress).toHaveBeenCalledWith({
        kind: 'sentry-dismiss',
        ticket: 'COD-1',
        reason: "won't fix"
      });
      expect(container.querySelector('.reasons')).toBeNull();
    });

    it('folds a snoozed bug away, opens it on a click and offers Wake', () => {
      const s = live(['COD-1', sentryReport()], ['COD-2', sentryReport()]);
      s.data.snoozes = [
        {
          ticket: 'COD-2',
          kind: 'sentry',
          event_at: NOW.toISOString(),
          at: NOW.toISOString(),
          actor: 'desk'
        }
      ];
      const { container, onPress } = mount(s);
      const bug = column(container, 'bug');
      expect(cards(bug)).toEqual(['sentry-row-COD-1']);
      expect(count(bug)).toBe('1');
      const fold = bug.querySelector('.snoozed-fold') as HTMLElement;
      expect(fold.textContent).toBe('1 snoozed until it recurs');
      fireEvent.click(fold);
      expect(cards(bug)).toEqual(['sentry-row-COD-1', 'sentry-row-COD-2']);
      expect(labels(container.querySelector('#sentry-row-COD-2'))).toEqual([
        'Wake'
      ]);
      fireEvent.click(button(container, 'COD-2', 'wake'));
      expect(onPress).toHaveBeenCalledWith({ kind: 'wake', ticket: 'COD-2' });
    });

    const snooze = (ticket: string) => ({
      ticket,
      kind: 'sentry',
      event_at: NOW.toISOString(),
      at: NOW.toISOString(),
      actor: 'desk'
    });

    it('keeps the snoozed fold open when the pane of its selected ticket closes', () => {
      const s = live(['COD-1', sentryReport()], ['COD-2', sentryReport()]);
      s.data.snoozes = [snooze('COD-2')];
      const m = model(s, NOW);
      const page = (selected: string | null) => (
        <SentryPage
          m={m}
          state={s}
          now={NOW.getTime()}
          selected={selected}
          onSelect={vi.fn()}
          pane={selected ? <aside aria-label="Pane">pane</aside> : null}
          threads={[]}
          onPress={vi.fn()}
        />
      );
      const { container, rerender } = render(page(null));
      expect(cards(column(container, 'bug'))).toEqual(['sentry-row-COD-1']);
      rerender(page('COD-2'));
      expect(cards(column(container, 'bug'))).toEqual([
        'sentry-row-COD-1',
        'sentry-row-COD-2'
      ]);
      rerender(page(null));
      expect(cards(column(container, 'bug'))).toEqual([
        'sentry-row-COD-1',
        'sentry-row-COD-2'
      ]);
    });

    it('opens the snoozed fold of one column only', () => {
      const s = live(
        ['COD-1', sentryReport()],
        ['COD-2', sentryReport()],
        ['COD-3', sentryReport({ verdict: 'transient' })],
        ['COD-4', sentryReport({ verdict: 'transient' })]
      );
      s.data.snoozes = [snooze('COD-2'), snooze('COD-4')];
      const { container } = mount(s);
      const fold = (name: 'bug' | 'transient') =>
        column(container, name).querySelector('.snoozed-fold') as HTMLElement;
      fireEvent.click(fold('bug'));
      expect(cards(column(container, 'bug'))).toEqual([
        'sentry-row-COD-1',
        'sentry-row-COD-2'
      ]);
      expect(cards(column(container, 'transient'))).toEqual([
        'sentry-row-COD-3'
      ]);
      expect(fold('transient').getAttribute('aria-expanded')).toBe('false');
    });
  });

  it('marks the selected card and draws the pane beside the board', () => {
    const { container } = mount(desk(['COD-1', sentryReport()]), 'COD-1', true);
    const card = container.querySelector('#sentry-row-COD-1');
    expect(card?.getAttribute('data-state')).toBe('selected');
    expect(card?.getAttribute('aria-current')).toBe('true');
    expect(container.querySelector('aside')).not.toBeNull();
  });
});
