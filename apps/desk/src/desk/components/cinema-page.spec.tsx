// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { model } from '../model';
import type { DeskState } from '../state';
import { NOW, filled } from '../view/fixtures';

import { CinemaPage } from './cinema-page';
import { stubDom } from './dom-stubs';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mount = (s: DeskState) =>
  render(
    <CinemaPage
      m={model(s, NOW)}
      state={s}
      now={NOW}
      onSelect={vi.fn()}
      onPress={vi.fn()}
    />
  );

describe('CinemaPage', () => {
  it('loads from the ideas and their cards, not from the open tickets', () => {
    const s = filled();
    s.data.ideas = null;
    s.data.suggestionCards = { rows: [], bucket: '' };
    mount(s);
    expect(screen.getByText('Loading…')).not.toBeNull();
    cleanup();
    s.data.ideas = [];
    s.data.suggestionCards = null;
    mount(s);
    expect(screen.getByText('Loading…')).not.toBeNull();
    cleanup();
    s.data.suggestionCards = { rows: [], bucket: '' };
    s.data.buckets.clear();
    mount(s);
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.getByText('Nothing on screen today')).not.toBeNull();
  });

  it('shows when the next reel comes, in the empty state too', () => {
    const s = filled();
    s.data.ideas = [];
    s.data.suggestionCards = { rows: [], bucket: '' };
    s.data.buckets.clear();
    if (!s.data.runs) throw new Error('the filled state has runs');
    s.data.runs.suggest = {
      next: {
        state: 'skipped',
        next: '2026-10-30',
        hour: 6,
        open: 20,
        cards: 0,
        lanes: [
          { lane: 'desk', open: 5, quota: 5 },
          { lane: 'admin', open: 5, quota: 5 },
          { lane: 'site', open: 5, quota: 5 },
          { lane: 'code', open: 5, quota: 5 }
        ],
        text: 'skipped, every lane full (open desk:5,admin:5,site:5,code:5)'
      }
    };
    mount(s);
    expect(
      screen.getByText(
        'desk 5/5 · admin 5/5 · site 5/5 · code 5/5 · No new reel today: every lane was full at 06:00 · next try tomorrow after 06:00'
      )
    ).not.toBeNull();
    expect(screen.getByText('Nothing on screen today')).not.toBeNull();
  });
});
