// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  NOW,
  backupState,
  payload,
  shared,
  tenant
} from '../../tenants/fixtures';
import { tenantsView } from '../../tenants/status';

import { DatabasePage } from './database-page';
import { stubDom } from './dom-stubs';

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mount = (data: Parameters<typeof tenantsView>[0]) =>
  render(<DatabasePage tenants={tenantsView(data, NOW)} now={NOW} />);

describe('DatabasePage', () => {
  it('says it is loading', () => {
    mount(null);
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('has an empty state before the NUC writes', () => {
    mount(payload([]));
    expect(screen.getByText('No platform data yet')).toBeTruthy();
  });

  it('draws the shared row first, then a row per tenant', () => {
    const { container } = mount(
      payload([
        tenant('zed'),
        tenant('acme'),
        shared({ backup: backupState() })
      ])
    );
    expect(
      [...container.querySelectorAll('tr[data-database]')].map((r) =>
        r.getAttribute('data-database')
      )
    ).toEqual(['_shared', 'acme', 'zed']);
    const first = container.querySelector('tr[data-database="_shared"]');
    expect(first?.textContent).toContain('3 of 57');
    expect(first?.textContent).toContain('9 at 08:15 UTC');
    expect(first?.textContent).toContain('48 MiB');
  });

  it('does not make rows clickable', () => {
    const { container } = mount(payload([tenant('acme'), shared()]));
    expect(container.querySelector('tr[tabindex]')).toBeNull();
  });

  it('says the preview volume has no data yet', () => {
    mount(payload([tenant('acme'), shared()]));
    expect(screen.getByText(/preview volume has no data yet/)).toBeTruthy();
  });
});
