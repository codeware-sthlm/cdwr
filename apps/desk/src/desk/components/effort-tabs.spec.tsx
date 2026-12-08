// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createState } from '../state';
import { usage } from '../view/fixtures';

import { stubDom } from './dom-stubs';
import { EffortBody, ShippedBody } from './effort-tabs';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NOW = new Date('2026-07-01T12:00:00Z');

describe('ShippedBody', () => {
  it('waits for the closed tickets instead of showing zero', () => {
    const s = createState();
    const { container } = render(<ShippedBody state={s} now={NOW} />);
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(container.querySelector('b')).toBeNull();
    expect(screen.queryByText(/No agent ticket closed/)).toBeNull();
  });

  it('says the closed tickets failed rather than loading for good', () => {
    const s = createState();
    s.errors.set('list:completed', { code: 'tool_error', message: 'boom' });
    render(<ShippedBody state={s} now={NOW} />);
    expect(
      screen.getByText("The closed tickets couldn't load from Linear.")
    ).toBeTruthy();
    expect(screen.queryByText('Loading…')).toBeNull();
  });
});

describe('EffortBody', () => {
  it('waits for the usage and the closed tickets', () => {
    const s = createState();
    s.data.closed = [];
    render(<EffortBody state={s} now={NOW} />);
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(screen.queryByText(/has usage recorded/)).toBeNull();
    cleanup();
    const t = createState();
    t.data.usage = usage;
    const { container } = render(<EffortBody state={t} now={NOW} />);
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(container.querySelector('b')).toBeNull();
  });

  it('says the usage table failed rather than loading for good', () => {
    const s = createState();
    s.data.closed = [];
    s.errors.set('usage', { code: 'tool_error', message: 'boom' });
    render(<EffortBody state={s} now={NOW} />);
    expect(
      screen.getByText("The usage table couldn't load from Supabase.")
    ).toBeTruthy();
    expect(screen.queryByText('Loading…')).toBeNull();
  });
});
