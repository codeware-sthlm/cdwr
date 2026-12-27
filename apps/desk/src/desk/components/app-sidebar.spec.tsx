// @vitest-environment jsdom
import { SidebarProvider } from '@codeware/shared/ui/shadcn/components/sidebar';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Model, model } from '../model';
import { pagesOn } from '../state';
import { NOW, filled } from '../view/fixtures';

import { AppSidebar } from './app-sidebar';
import { stubDom } from './dom-stubs';

const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

const build = vi.hoisted(() => ({ sha: null as string | null }));
vi.mock('../../build-info', () => ({ deskSha: () => build.sha }));

const mount = (sha: string | null, behind?: Model['deskBehind']) => {
  build.sha = sha;
  const m = { ...model(filled(), NOW), deskBehind: behind ?? null };
  return render(
    <SidebarProvider>
      <AppSidebar
        m={m}
        view="overview"
        counts={{}}
        connection={filled().data.connection}
        fresh=""
        onPage={vi.fn()}
        onSettings={vi.fn()}
      />
    </SidebarProvider>
  );
};

beforeEach(() => stubDom());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AppSidebar pages', () => {
  const views = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLElement>('[data-view]')].map(
      (r) => r.dataset.view
    );

  it('brands the top with the desk icon', () => {
    const { container } = mount(SHA);
    expect(
      container
        .querySelector('[data-sidebar="header"] img')
        ?.getAttribute('src')
    ).toBe('/icons/icon-192.png');
  });

  it('lists the desktop pages at desktop width', () => {
    const { container } = mount(SHA);
    expect(views(container)).toEqual(pagesOn('desktop'));
    expect(views(container)).not.toContain('home');
  });
});

describe('AppSidebar footer', () => {
  it('links the commit the desk was built from', () => {
    const { container } = mount(SHA);
    const link = container.querySelector<HTMLAnchorElement>('#version a');
    expect(link?.textContent).toBe('desk a1b2c3d');
    expect(link?.href).toBe(
      `https://github.com/codeware-sthlm/cdwr/commit/${SHA}`
    );
    expect(container.querySelector('#version')?.textContent).not.toContain(
      'update available'
    );
  });

  it('says local build without a commit', () => {
    const { container } = mount(null);
    expect(container.querySelector('#version')?.textContent).toBe(
      'local build'
    );
    expect(container.querySelector('#version a')).toBeNull();
  });

  it('flags an update with main in the title', () => {
    const { container } = mount(SHA, {
      runs: 'sha-a1b2c3d',
      main: 'sha-9999999'
    });
    const flag = container.querySelector<HTMLElement>('#version [title]');
    expect(flag?.textContent).toBe('update available');
    expect(flag?.title).toBe('main has sha-9999999');
    expect(container.querySelector('#version .bg-warn')).not.toBeNull();
  });

  it('has no Slack button', () => {
    const { container } = mount(SHA);
    expect(container.querySelector('[data-w="notices"]')).toBeNull();
    expect(container.textContent).not.toContain('Slack');
  });
});
