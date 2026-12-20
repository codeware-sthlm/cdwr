import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  PayloadProvider,
  type PayloadValue
} from '../providers/PayloadProvider';

import { DocsSignIn } from './DocsSignIn';

const setup = (
  state: 'signed-out' | 'code',
  locale = 'en',
  localizePath?: (path: string) => string
) => {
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
          localizePath,
          navigate: vi.fn(),
          getCurrentPath: () => '/docs/guide'
        } as unknown as PayloadValue
      }
    >
      <DocsSignIn state={state} loginPath="/login" codeStep="code" />
    </PayloadProvider>
  );
};

describe('DocsSignIn', () => {
  it('asks a visitor who is signed out to sign in', () => {
    setup('signed-out');

    expect(
      screen.getByRole('heading', { level: 1, name: 'Docs for members' })
    ).toBeTruthy();
    expect(
      screen.getByText('These docs are for members. Sign in to read them.')
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')
    ).toBe('/login?from=%2Fdocs%2Fguide');
  });

  it('asks a session that owes the code for it', () => {
    setup('code');

    expect(
      screen.getByRole('link', { name: 'Enter code' }).getAttribute('href')
    ).toBe('/login?step=code&from=%2Fdocs%2Fguide');
    expect(
      screen.getByText(/Enter the code from your authenticator app/)
    ).toBeTruthy();
  });

  it('keeps the language of the page, there and back', () => {
    setup('signed-out', 'sv', (path) =>
      path.startsWith('/sv') ? path : `/sv${path}`
    );

    expect(
      screen.getByRole('link', { name: 'Logga in' }).getAttribute('href')
    ).toBe('/sv/login?from=%2Fsv%2Fdocs%2Fguide');
  });
});
