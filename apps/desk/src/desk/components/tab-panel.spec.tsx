// @vitest-environment jsdom
import { Tabs, TabsTrigger } from '@codeware/shared/ui/shadcn/components/tabs';
import { cleanup, render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TabPanel, TabStrip } from './tab-panel';

/** The strip's and the selected tab's edges, as jsdom has no layout */
const edges = {
  strip: { left: 100, right: 300 },
  tab: { left: 150, right: 250 }
};

/** What `ResizeObserver` was given, to fire it by hand */
let resized: (() => void) | null = null;

/** What `ResizeObserver` watches */
let watched: Element[] = [];

/** The strip's scroll position, which jsdom ignores */
let scrolled = 0;

const rect = ({ left, right }: { left: number; right: number }): DOMRect =>
  DOMRect.fromRect({ x: left, y: 0, width: right - left, height: 10 });

/** Lays out the strip and its selected tab from `edges`, and keeps the strip's scroll position */
const layout = (): void => {
  scrolled = 0;
  resized = null;
  watched = [];
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      return rect(
        this.getAttribute('role') === 'tab' ? edges.tab : edges.strip
      );
    }
  );
  vi.spyOn(Element.prototype, 'scrollLeft', 'get').mockImplementation(
    () => scrolled
  );
  vi.spyOn(Element.prototype, 'scrollLeft', 'set').mockImplementation((v) => {
    scrolled = v;
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe = (el: Element) => {
        watched.push(el);
      };
      unobserve = () => undefined;
      disconnect = () => undefined;
    }
  );
};

const mount = () =>
  render(
    <Tabs value="b">
      <TabStrip tab="b">
        <TabsTrigger value="a">A</TabsTrigger>
        <TabsTrigger value="b">B</TabsTrigger>
      </TabStrip>
      <TabPanel tab="b">Body</TabPanel>
    </Tabs>
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('TabStrip', () => {
  it('scrolls right until a selected tab beyond the right edge shows', () => {
    layout();
    edges.tab = { left: 250, right: 340 };
    mount();
    expect(scrolled).toBe(40);
  });

  it('scrolls left until a selected tab beyond the left edge shows', () => {
    layout();
    edges.tab = { left: 60, right: 160 };
    mount();
    expect(scrolled).toBe(-40);
  });

  it('leaves the scroll alone when the selected tab shows', () => {
    layout();
    edges.tab = { left: 150, right: 250 };
    mount();
    expect(scrolled).toBe(0);
  });

  it('scrolls again when the strip resizes', () => {
    layout();
    edges.tab = { left: 150, right: 250 };
    mount();
    expect(scrolled).toBe(0);
    edges.tab = { left: 250, right: 320 };
    act(() => resized?.());
    expect(scrolled).toBe(20);
  });
});

describe('TabStrip watching', () => {
  it('watches the tab list as well as the strip, as a growing count widens the list', () => {
    layout();
    mount();
    expect(watched.map((el) => el.getAttribute('role'))).toContain('tablist');
    expect(watched).toHaveLength(2);
  });
});

describe('TabPanel', () => {
  it('is the tab panel the selected tab controls, with a focus ring', () => {
    layout();
    edges.tab = { left: 150, right: 250 };
    mount();
    const panel = screen.getByRole('tabpanel');
    expect(panel.id).toBe(
      screen.getByRole('tab', { selected: true }).getAttribute('aria-controls')
    );
    expect(panel.className).toContain('focus-visible:outline-2');
    expect(panel.className).toContain('focus-visible:outline-ring');
  });
});
