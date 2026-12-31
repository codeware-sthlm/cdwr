// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NOW } from '../view/fixtures';
import { LOOP_KIND_TEXT, type Loop, type LoopKind } from '../view/loops';

import { stubDom } from './dom-stubs';
import {
  LOOP_KIND_VARIANT,
  LoopKindBadge,
  LoopRow,
  LoopText
} from './loop-row';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const KINDS = [
  'apply-stopped',
  'before-merge',
  'after-merge',
  'handoff',
  'deploy-failed',
  'merge-queue',
  'gap',
  'command-refused',
  'review',
  'plan',
  'question',
  'label',
  'request',
  'approved'
] as const satisfies readonly LoopKind[];

const LONG = 'The desk chat proposes ticket edits as cards, '.repeat(3).trim();

const loop = (over: Partial<Loop> = {}): Loop => ({
  id: 'review:COD-1310',
  kind: 'review',
  group: 'waiting',
  ticket: 'COD-1310',
  since: null,
  title: 'The desk chat proposes ticket edits as cards',
  why: 'PR #1331',
  detail: 'PR #1331 · kernel path chat.sh · checks green',
  action: null,
  ...over
});

describe('LoopText', () => {
  it('draws the ticket and title, then the detail', () => {
    const { container } = render(<LoopText loop={loop()} />);
    expect(container.querySelector('[data-line="head"]')?.textContent).toBe(
      'COD-1310 · The desk chat proposes ticket edits as cards'
    );
    expect(container.querySelector('[data-line="detail"]')?.textContent).toBe(
      'PR #1331 · kernel path chat.sh · checks green'
    );
  });

  it('says why on the first line of a loop without a title, and nothing under it', () => {
    const { container } = render(
      <LoopText
        loop={loop({
          ticket: null,
          title: null,
          why: 'nuc image rolled back',
          detail: null
        })}
      />
    );
    expect(container.querySelector('[data-line="head"]')?.textContent).toBe(
      'nuc image rolled back'
    );
    expect(container.querySelector('[data-line="detail"]')).toBeNull();
  });

  it('runs a watching row into one line', () => {
    const { container } = render(
      <LoopText
        oneLine
        loop={loop({ detail: '→ closes when sha-a92cec9 deploys green' })}
      />
    );
    expect(container.querySelectorAll('[data-line]')).toHaveLength(1);
    expect(container.textContent).toContain('→ closes when sha-a92cec9');
  });

  it('says the closing condition once on a watching row without a title', () => {
    const { container } = render(
      <LoopText
        oneLine
        loop={loop({
          title: null,
          why: '2 checks after the merge',
          detail: '→ closes when 2 checks after the merge are done'
        })}
      />
    );
    expect(container.textContent).toBe(
      'COD-1310 · → closes when 2 checks after the merge are done'
    );
  });

  it('truncates a 110-character title inside a one-column grid instead of widening the row', () => {
    expect(LONG.length).toBeGreaterThanOrEqual(110);
    const { container } = render(<LoopText loop={loop({ title: LONG })} />);
    const head = container.querySelector('[data-line="head"]');
    expect(head?.classList.contains('truncate')).toBe(true);
    const grid = head?.parentElement;
    expect(grid?.classList.contains('grid-cols-1')).toBe(true);
    expect(grid?.classList.contains('min-w-0')).toBe(true);
  });
});

describe('LoopRow', () => {
  it('truncates a long title in both layouts and keeps the row link', () => {
    for (const layout of ['wide', 'narrow'] as const) {
      const onOpen = vi.fn();
      const { container, unmount } = render(
        <ul>
          <LoopRow
            loop={loop({ title: LONG })}
            now={NOW}
            layout={layout}
            onOpen={onOpen}
          />
        </ul>
      );
      const open = container.querySelector('[data-open]');
      expect(open?.classList.contains('min-w-0')).toBe(true);
      expect(
        container
          .querySelector('[data-line="head"]')
          ?.classList.contains('truncate')
      ).toBe(true);
      fireEvent.click(screen.getByRole('button'));
      expect(onOpen).toHaveBeenCalledTimes(1);
      unmount();
    }
  });

  it('draws a row nothing opens without a link', () => {
    render(
      <ul>
        <LoopRow loop={loop()} now={NOW} layout="narrow" onOpen={null} />
      </ul>
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('LoopKindBadge', () => {
  it('colours every kind from the badge variants, broken kinds red', () => {
    for (const kind of KINDS) {
      const { container, unmount } = render(<LoopKindBadge kind={kind} />);
      const badge = container.querySelector('[data-slot="badge"]');
      expect(badge?.getAttribute('data-variant')).toBe(LOOP_KIND_VARIANT[kind]);
      expect(badge?.textContent).toBe(LOOP_KIND_TEXT[kind]);
      unmount();
    }
    expect(LOOP_KIND_VARIANT['apply-stopped']).toBe('destructive');
    expect(LOOP_KIND_VARIANT.review).toBe('brand');
    expect(LOOP_KIND_VARIANT.plan).toBe('warning');
    expect(LOOP_KIND_VARIANT.approved).toBe('muted');
  });
});
