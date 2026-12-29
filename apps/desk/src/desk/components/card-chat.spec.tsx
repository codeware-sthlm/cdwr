// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChatThreadRow } from '../../supabase';

import { CardChat } from './card-chat';

afterEach(cleanup);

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

const icon = (c: HTMLElement): HTMLButtonElement | null =>
  c.querySelector('[data-card-chat]');

describe('CardChat', () => {
  it('renders nothing without a thread naming the card first', () => {
    const { container } = render(
      <CardChat
        id="COD-12"
        threads={[thread('a', 'Question about COD-123')]}
        onPress={vi.fn()}
      />
    );
    expect(icon(container)).toBeNull();
  });

  it('shows the icon alone for one thread, and opens it without reaching the card', () => {
    const onPress = vi.fn();
    const onCard = vi.fn();
    const { container } = render(
      <div onClick={onCard}>
        <CardChat
          id="COD-12"
          threads={[thread('a', 'Question about COD-12')]}
          onPress={onPress}
        />
      </div>
    );
    const b = icon(container);
    expect(b?.getAttribute('aria-label')).toBe('Open chat about COD-12');
    expect(b?.getAttribute('title')).toBe('1 chat thread');
    expect(b?.textContent).toBe('');
    fireEvent.click(b as HTMLButtonElement);
    expect(onPress).toHaveBeenCalledWith({ kind: 'chat-thread', thread: 'a' });
    expect(onCard).not.toHaveBeenCalled();
  });

  it('lets a key pressed on the icon reach the page', () => {
    const onKey = vi.fn();
    document.addEventListener('keydown', onKey);
    const { container } = render(
      <CardChat
        id="COD-12"
        threads={[thread('a', 'Question about COD-12')]}
        onPress={vi.fn()}
      />
    );
    fireEvent.keyDown(icon(container) as HTMLButtonElement, { key: 'Escape' });
    document.removeEventListener('keydown', onKey);
    expect(onKey).toHaveBeenCalled();
  });

  it('counts above one and opens the newest open thread', () => {
    const onPress = vi.fn();
    const { container } = render(
      <CardChat
        id="COD-12"
        threads={[
          thread('a', 'Question about COD-12', '2026-10-29T08:00:00Z'),
          thread('b', 'Question about COD-12', '2026-10-29T09:00:00Z'),
          thread('c', 'Question about COD-12', '2026-10-29T10:00:00Z', 'closed')
        ]}
        onPress={onPress}
      />
    );
    const b = icon(container) as HTMLButtonElement;
    expect(b.textContent).toBe('3');
    expect(b.getAttribute('title')).toBe('3 chat threads');
    fireEvent.click(b);
    expect(onPress).toHaveBeenCalledWith({ kind: 'chat-thread', thread: 'b' });
  });
});
