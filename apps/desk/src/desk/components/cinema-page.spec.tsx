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
});
