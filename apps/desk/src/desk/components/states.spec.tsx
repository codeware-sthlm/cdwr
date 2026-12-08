// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Loading, Nothing } from './states';

describe('Nothing', () => {
  it('shows the title alone, without icon, description or action', () => {
    const { container } = render(<Nothing title="No tickets" />);
    expect(
      container.querySelector('[data-slot="empty-title"]')?.textContent
    ).toBe('No tickets');
    expect(container.querySelector('[data-slot="empty-icon"]')).toBeNull();
    expect(
      container.querySelector('[data-slot="empty-description"]')
    ).toBeNull();
    expect(container.querySelector('[data-slot="empty-content"]')).toBeNull();
  });

  it('shows the icon, description and action when given', () => {
    const { container } = render(
      <Nothing
        title="No review yet."
        icon={<svg data-icon />}
        action={<button type="button">Review now</button>}
      >
        The review runs daily.
      </Nothing>
    );
    expect(
      container.querySelector('[data-slot="empty-icon"] [data-icon]')
    ).not.toBeNull();
    expect(
      container.querySelector('[data-slot="empty-description"]')?.textContent
    ).toBe('The review runs daily.');
    expect(
      container.querySelector('[data-slot="empty-content"] button')?.textContent
    ).toBe('Review now');
  });

  it('draws no border of its own', () => {
    const { container } = render(<Nothing title="No tickets" />);
    const empty = container.querySelector('[data-nothing]');
    expect(empty?.className.split(' ')).not.toContain('border');
  });
});

describe('Loading', () => {
  it('is one polite status line reading Loading…', () => {
    const { getByRole } = render(<Loading />);
    const line = getByRole('status');
    expect(line.tagName).toBe('P');
    expect(line.getAttribute('aria-live')).toBe('polite');
    expect(line.textContent).toBe('Loading…');
  });

  it('takes a label of its own', () => {
    const { getByRole } = render(<Loading label="Loading the runs…" />);
    expect(getByRole('status').textContent).toBe('Loading the runs…');
  });
});
