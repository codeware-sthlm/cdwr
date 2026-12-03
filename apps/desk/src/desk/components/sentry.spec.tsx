// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { model } from '../model';
import { type DeskState, createState } from '../state';
import { NOW, carries, sentryIssue, sentryReport } from '../view/fixtures';

import { PANEL } from './card-ui';
import { SentryCard } from './sentry';

const card = (s: DeskState) =>
  render(<SentryCard m={model(s, NOW)} />).container;

/** A desk whose open tickets are the given sentry tickets */
const desk = (...read: [string, ReturnType<typeof sentryReport>][]) => {
  const s = createState();
  s.data.buckets.set(
    'unstarted',
    read.map(([id], i) => sentryIssue(id, `CMS-${i + 1}`))
  );
  for (const [id, report] of read) {
    s.details.set(id, {
      steps: 0,
      done: 0,
      next: null,
      idea: null,
      sentry: report,
      blockedBy: [],
      pr: null,
      prAt: null
    });
  }
  return s;
};

describe('SentryCard', () => {
  it('draws nothing without a sentry ticket', () => {
    expect(card(createState()).firstElementChild).toBeNull();
  });

  it('counts the tickets in its heading, on the plain frame', () => {
    const c = card(
      desk(
        ['COD-1', sentryReport()],
        ['COD-2', sentryReport({ verdict: 'noise' })]
      )
    );
    expect(c.querySelector('h2')?.textContent).toBe('Sentry · 2');
    expect(carries(c.querySelector('article'), PANEL)).toBe(true);
    expect(c.querySelectorAll('li')).toHaveLength(2);
  });

  it('shows the verdict, short id, tenant, release and todo of a row', () => {
    const li = card(desk(['COD-1', sentryReport()])).querySelector('li');
    expect(li?.querySelector('.verdict')?.textContent).toBe('bug');
    expect(li?.querySelector('.short-id')?.textContent).toBe('CMS-1');
    expect(li?.querySelector('.tenant')?.textContent).toBe('acme');
    expect(li?.querySelector('.release')?.textContent).toBe('cdwr-cms@1.2.3');
    expect(li?.querySelector('.what')?.textContent).toBe('page query fails');
    expect(li?.querySelector('.todo')?.textContent).toBe(
      'Ready it (agent:ready) or cancel it'
    );
  });

  it('links to the ticket and to Sentry in new tabs', () => {
    const links = Array.from(
      card(desk(['COD-1', sentryReport()])).querySelectorAll('li a')
    );
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['COD-1', 'https://linear.app/codeware/issue/COD-1'],
      ['Sentry', 'https://codeware.sentry.io/issues/123/']
    ]);
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });

  it('shows a dash for what a row lacks, and no Sentry link', () => {
    const li = card(
      desk([
        'COD-1',
        sentryReport({ verdict: null, release: null, tenant: null, url: null })
      ])
    ).querySelector('li');
    expect(li?.querySelector('.verdict')?.textContent).toBe('unread');
    expect(li?.querySelector('.tenant')?.textContent).toBe('–');
    expect(li?.querySelector('.release')?.textContent).toBe('–');
    expect(li?.querySelectorAll('a')).toHaveLength(1);
  });

  it('shows a dash as the verdict of a ticket not read yet', () => {
    const s = desk();
    s.data.buckets.set('unstarted', [sentryIssue('COD-1', 'CMS-1')]);
    const li = card(s).querySelector('li');
    expect(li?.querySelector('.verdict')?.textContent).toBe('–');
    expect(li?.querySelector('.todo')?.textContent).toBe('Reading the ticket…');
  });
});
