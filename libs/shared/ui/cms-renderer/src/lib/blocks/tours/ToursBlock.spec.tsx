import type { Tour } from '@codeware/shared/util/payload-types';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { fixtureTour } from '../../fixtures';
import {
  PayloadProvider,
  type PayloadValue
} from '../../providers/PayloadProvider';

import { ToursBlock } from './ToursBlock';

const setup = (overrides: Partial<Tour>, locale = 'en') => {
  // The provider mounts a toaster, which asks the browser about colour scheme
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn()
  })) as unknown as typeof window.matchMedia;
  return render(
    <PayloadProvider
      value={
        {
          locale,
          navigate: vi.fn(),
          localizePath: (path: string) => path
        } as unknown as PayloadValue
      }
    >
      <ToursBlock
        blockType="tours"
        title="Tours"
        tours={[fixtureTour({ title: 'Harvest', ...overrides })]}
      />
    </PayloadProvider>
  );
};

describe('ToursBlock', () => {
  it('says how many places are left on a tour with few seats', () => {
    setup({ seatsLeft: 2 });

    expect(screen.getByText('2 places left')).toBeTruthy();
  });

  it('says one place is left in the singular', () => {
    setup({ seatsLeft: 1 });

    expect(screen.getByText('1 place left')).toBeTruthy();
  });

  it('says it in Swedish', () => {
    setup({ seatsLeft: 3 }, 'sv');

    expect(screen.getByText('3 platser kvar')).toBeTruthy();
  });

  it('says nothing with plenty of seats or no maximum', () => {
    const { unmount } = setup({ seatsLeft: 6 });
    expect(screen.queryByText(/left$/)).toBeNull();
    unmount();

    setup({ seatsLeft: null });
    expect(screen.queryByText(/left$/)).toBeNull();
  });

  it('says nothing about seats on a tour closed to signups', () => {
    setup({ seatsLeft: 2, signupsClosed: true });

    expect(screen.queryByText('2 places left')).toBeNull();
  });

  it('keeps the full and queue badges ahead of the seats left', () => {
    const { unmount } = setup({ seatsLeft: 2, signupsFull: true });
    expect(screen.queryByText('2 places left')).toBeNull();
    expect(screen.getByText('Full')).toBeTruthy();
    unmount();

    setup({ seatsLeft: 2, signupsQueueOnly: true });
    expect(screen.queryByText('2 places left')).toBeNull();
    expect(screen.getByText('Waiting list')).toBeTruthy();
  });
});
