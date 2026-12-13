import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  PayloadProvider,
  type PayloadValue
} from '../providers/PayloadProvider';

import { LocaleSelect } from './LocaleSelect';

const english = { code: 'en', label: 'English', href: '/about', current: true };
const swedish = {
  code: 'sv',
  label: 'Svenska',
  href: '/sv/about',
  current: false
};

const setup = (languages: PayloadValue['languages'], locale = 'en') => {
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
      value={{ chrome: 'outlined', languages, locale } as PayloadValue}
    >
      <LocaleSelect />
    </PayloadProvider>
  );
};

describe('LocaleSelect', () => {
  it('renders nothing for one language', () => {
    setup([english]);

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders nothing without languages', () => {
    setup(undefined);

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('names the trigger in the visitor’s language', () => {
    setup([english, swedish], 'sv');

    expect(screen.getByRole('button', { name: 'Välj språk' })).toBeTruthy();
  });

  it('lists each language as a plain link, marking the current one', async () => {
    setup([english, swedish]);

    await userEvent.click(
      screen.getByRole('button', { name: 'Select language' })
    );

    const en = await screen.findByRole('menuitem', { name: 'English' });
    const sv = screen.getByRole('menuitem', { name: 'Svenska' });

    expect(en.getAttribute('href')).toBe('/about');
    expect(en.getAttribute('aria-current')).toBe('true');
    expect(sv.getAttribute('href')).toBe('/sv/about');
    expect(sv.getAttribute('hreflang')).toBe('sv');
    expect(sv.getAttribute('aria-current')).toBeNull();
  });
});
