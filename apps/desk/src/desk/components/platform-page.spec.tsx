// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NO_HOST_TITLE, type PlatformApi } from '../../tenants/actions';
import { NOW, flyApp, payload, shared, tenant } from '../../tenants/fixtures';
import { tenantsView } from '../../tenants/status';
import type { SentryRow } from '../model';

import { PlatformPage, SCHEDULER_LINE } from './platform-page';

afterEach(cleanup);

const issue: SentryRow = {
  id: 'COD-9',
  title: 'Seed hook fails',
  url: 'https://linear.app/x/issue/COD-9',
  shortId: 'CMS-1',
  verdict: 'bug',
  release: null,
  tenant: 'acme',
  sentryUrl: null,
  agent: null,
  snoozed: false,
  todo: ''
};

const mount = (over: Partial<PlatformApi> = {}) => {
  const send = vi.fn<PlatformApi['send']>(() =>
    Promise.resolve({ id: 1, status: 'pending', note: null })
  );
  const api: PlatformApi = {
    can: true,
    host: 'nuc',
    commands: new Map(),
    send,
    ...over
  };
  const tenants = tenantsView(
    payload([tenant('acme'), shared({ apps: [flyApp('cdwr-cms', 'cms')] })]),
    NOW
  );
  render(
    <PlatformPage tenants={tenants} motions={[]} sentry={[issue]} api={api} />
  );
  return { send };
};

const tap = (key: string) =>
  fireEvent.click(
    document.querySelector(`[data-platform-line="${key}"]`) as HTMLElement
  );

const button = (id: string) =>
  document.querySelector(`[data-platform="${id}"]`) as HTMLButtonElement | null;

describe('PlatformPage', () => {
  it('shows a line per app and how many are healthy', () => {
    mount();
    const keys = Array.from(
      document.querySelectorAll('[data-platform-line]')
    ).map((el) => el.getAttribute('data-platform-line'));
    expect(keys.sort()).toEqual([
      '_shared:cdwr-cms',
      'acme:cdwr-cms-acme',
      'acme:cdwr-headless-acme'
    ]);
    expect(document.body.textContent).toContain('of 3 healthy');
    expect(document.body.textContent).toContain('1 Sentry');
    expect(document.body.textContent).toContain(
      'Facts from the NUC every 10 min'
    );
  });

  it('opens the sheet of a line with its commands and Sentry issues', () => {
    mount();
    tap('acme:cdwr-cms-acme');
    expect(button('restart cdwr-cms-acme')).not.toBeNull();
    expect(button('rollback cdwr-cms-acme')).not.toBeNull();
    expect(button('gate close')?.textContent).toContain('Close the site gate');
    expect(button('gate open')?.textContent).toContain('Open the site gate');
    expect(screen.getByText('CMS-1 Seed hook fails')).toBeTruthy();
    expect(document.body.textContent).toContain(
      'Each action asks you to confirm first.'
    );
  });

  it('replaces the buttons with the confirm step, and Cancel brings them back', () => {
    const { send } = mount();
    tap('acme:cdwr-cms-acme');
    fireEvent.click(button('gate close') as HTMLElement);
    expect(button('gate close')).toBeNull();
    expect(document.body.textContent).toContain(SCHEDULER_LINE);
    fireEvent.change(screen.getByLabelText(/Type acme to confirm/), {
      target: { value: 'acme' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(send).not.toHaveBeenCalled();
    expect(button('gate close')).not.toBeNull();
  });

  it('sends the command once the slug is typed', () => {
    const { send } = mount();
    tap('acme:cdwr-cms-acme');
    fireEvent.click(button('gate close') as HTMLElement);
    fireEvent.change(screen.getByLabelText(/Type acme to confirm/), {
      target: { value: 'acme' }
    });
    fireEvent.click(screen.getByRole('button', { name: /^Confirm:/ }));
    expect(send).toHaveBeenCalledWith('nuc', 'gate', {
      tenant: 'acme',
      action: 'close'
    });
  });

  it('gives the shared row a sheet without buttons', () => {
    mount();
    tap('_shared:cdwr-cms');
    expect(document.querySelector('[data-platform-sheet]')).not.toBeNull();
    expect(document.querySelector('[data-platform]')).toBeNull();
  });

  it('disables the buttons without a host', () => {
    mount({ host: null });
    tap('acme:cdwr-cms-acme');
    const restart = button('restart cdwr-cms-acme');
    expect(restart?.disabled).toBe(true);
    expect(restart?.title).toBe(NO_HOST_TITLE);
  });
});
