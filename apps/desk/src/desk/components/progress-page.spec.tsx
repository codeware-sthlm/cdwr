// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { PhoneProgress } from '../view/phone';

import { ProgressPage } from './progress-page';

afterEach(cleanup);

const ticket = (over: Partial<PhoneProgress> = {}): PhoneProgress => ({
  ticket: 'COD-20',
  title: 'Working one',
  done: 1,
  steps: 5,
  next: 'View model',
  ci: 'running',
  url: 'https://linear.app/x/issue/COD-20',
  upNext: ['Step 2: View model', 'Step 3: Pages'],
  pr: {
    number: 21,
    ci: 'running',
    copilot: 'requested',
    mergeable: 'mergeable',
    threads: 2
  },
  ...over
});

const card = (id: string) =>
  document.querySelector(`[data-progress="${id}"]`) as HTMLElement;

describe('ProgressPage', () => {
  it('draws a card per ticket with its link, steps and up next', () => {
    render(
      <ProgressPage
        progress={[ticket(), ticket({ ticket: 'COD-21', upNext: [] })]}
        loaded
      />
    );
    const first = card('COD-20');
    expect(first.textContent).toContain('Step 2 of 5');
    expect(first.textContent).toContain('Up next');
    expect(first.textContent).toContain('Step 3: Pages');
    expect(first.querySelector('a')?.getAttribute('href')).toBe(
      'https://linear.app/x/issue/COD-20'
    );
    expect(card('COD-21').textContent).not.toContain('Up next');
  });

  it('shows the PR chips', () => {
    render(<ProgressPage progress={[ticket()]} loaded />);
    const text = card('COD-20').textContent;
    expect(text).toContain('PR #21');
    expect(text).toContain('CI running');
    expect(text).toContain('Copilot requested');
    expect(text).toContain('Mergeable');
    expect(text).toContain('2 unresolved');
  });

  it('skips the parts the watch does not carry', () => {
    render(
      <ProgressPage
        progress={[
          ticket({
            pr: {
              number: 3,
              ci: null,
              copilot: null,
              mergeable: 'conflicting',
              threads: 0
            }
          })
        ]}
        loaded
      />
    );
    const text = card('COD-20').textContent;
    expect(text).toContain('Conflicting');
    expect(text).not.toContain('CI');
    expect(text).not.toContain('unresolved');
  });

  it('says so without a PR', () => {
    render(<ProgressPage progress={[ticket({ pr: null })]} loaded />);
    expect(card('COD-20').textContent).toContain('No PR yet');
  });

  it('lights the card a link asked for', () => {
    render(
      <ProgressPage
        progress={[ticket(), ticket({ ticket: 'COD-21' })]}
        loaded
        item={{ id: 'COD-21', seq: 1 }}
      />
    );
    expect(card('COD-21').dataset.lit).toBe('true');
    expect(card('COD-20').dataset.lit).toBeUndefined();
  });

  it('says nothing is in progress', () => {
    render(<ProgressPage progress={[]} loaded />);
    expect(document.body.textContent).toContain('No ticket in progress');
  });
});
