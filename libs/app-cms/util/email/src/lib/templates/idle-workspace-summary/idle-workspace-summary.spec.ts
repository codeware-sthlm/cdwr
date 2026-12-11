import { describe, expect, it } from 'vitest';

import { renderIdleWorkspaceSummaryMail } from './idle-workspace-summary';

const base = {
  locale: 'en' as const,
  warned: [{ name: 'Warned Co', deleteOn: new Date('2026-11-01T03:00:00Z') }],
  deleted: [{ name: 'Gone Co', usersDeleted: 2 }],
  provisioned: [{ name: 'Traces Co' }],
  unwarned: [{ name: 'Bounce Co' }],
  failed: [{ name: 'Broken Co', error: 'connection reset' }],
  adminUrl: 'https://cms.example.com/admin'
};

describe('renderIdleWorkspaceSummaryMail', () => {
  it('has a fixed subject', () => {
    expect(renderIdleWorkspaceSummaryMail(base).subject).toBe(
      'Idle workspace cleanup'
    );
  });

  it('lists each outcome', () => {
    const { text } = renderIdleWorkspaceSummaryMail(base);

    expect(text).toContain('Warned Co');
    expect(text).toContain('Warned, deletes on November 1, 2026');
    expect(text).toContain('Gone Co');
    expect(text).toContain('Deleted, with 2 user(s) removed');
    expect(text).toContain('Traces Co');
    expect(text).toContain('deprovision by hand');
    expect(text).toContain('Bounce Co');
    expect(text).toContain('warning mail failed');
    expect(text).toContain('Broken Co');
    expect(text).toContain('Could not be handled: connection reset');
  });

  it('has no sign-off without a brand', () => {
    const { html, text } = renderIdleWorkspaceSummaryMail(base);

    expect(html).not.toContain('<p style="margin:24px 0 0">');
    // The last line is the last detail row, not a blank line and a sign-off
    expect(text.split('\n').at(-1)).toMatch(/^Traces Co: /);
  });

  it('signs off with the brand name when there is one', () => {
    const { html, text } = renderIdleWorkspaceSummaryMail({
      ...base,
      brand: { name: 'Acme Platform' }
    });

    expect(html).toContain('<p style="margin:24px 0 0">Acme Platform</p>');
    expect(text.endsWith('\n\nAcme Platform')).toBe(true);
  });

  it('renders in Swedish', () => {
    const { text } = renderIdleWorkspaceSummaryMail({ ...base, locale: 'sv' });

    expect(text).toContain('Varnad, tas bort den 1 november 2026');
    expect(text).toContain('Kunde inte hanteras: connection reset');
  });
});
