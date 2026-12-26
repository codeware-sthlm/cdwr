// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RUN_51864122801, deployRun } from '../view/fixtures';
import { deployAppRows, deployRows } from '../view/sites';

import { DeployRunPane } from './deploy-run-pane';

afterEach(cleanup);

const NOW = new Date('2026-12-26T10:20:00Z');
const RUN_ID = 51864122801;

const run = deployRows(
  [
    deployRun(
      30,
      {
        run_id: RUN_ID,
        status: 'completed',
        conclusion: 'failure',
        started_at: '2026-12-26T09:41:00Z',
        updated_at: '2026-12-26T09:47:12Z'
      },
      NOW
    )
  ],
  NOW
)[0];

const mount = (results: Parameters<typeof deployAppRows>[0]) => {
  const onClose = vi.fn();
  const utils = render(
    <DeployRunPane
      run={run}
      apps={deployAppRows(results, { runId: RUN_ID, attempt: 1 })}
      now={NOW}
      onClose={onClose}
    />
  );
  return { ...utils, onClose };
};

describe('DeployRunPane', () => {
  it('names the run and links to it on GitHub', () => {
    mount(RUN_51864122801);
    expect(
      screen.getByRole('heading', { name: `Deploy run #${RUN_ID}` })
    ).toBeTruthy();
    const link = screen.getByRole('link', { name: /Open run/ });
    expect(link.getAttribute('href')).toBe(
      `https://github.com/codeware-sthlm/cdwr/actions/runs/${RUN_ID}`
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('lists the failed app first with its error line and the rerun link', () => {
    const { container } = mount(RUN_51864122801);
    const rows = [
      ...container.querySelectorAll<HTMLElement>('table tr[data-app-result]')
    ].map((r) => r.getAttribute('data-app-result'));
    expect(rows[0]).toBe('cdwr-cms-ks-vininfo');
    expect(rows).toHaveLength(7);
    const table = container.querySelector('table') as HTMLElement;
    expect(table.textContent).toContain(
      'stream error: stream ID 3; INTERNAL_ERROR; received from peer'
    );
    expect(table.textContent).toContain('still serving');
    expect(table.textContent).toContain('transient');
    expect(
      table.querySelectorAll('a[href$="/actions/runs/51864122801"]')
    ).toHaveLength(1);
  });

  it('says a failed app that serves nothing is not serving', () => {
    const [failed] = RUN_51864122801.filter((r) => r.outcome === 'failed');
    const { container } = mount([{ ...failed, still_serving: false }]);
    expect(
      container.querySelector('table [data-serving="not"]')?.textContent
    ).toBe('not serving');
  });

  it('says so when the run has no per-app results', () => {
    mount([]);
    expect(screen.getByText('No per-app results for this run')).toBeTruthy();
  });

  it('says so while the table is missing', () => {
    mount(null);
    expect(screen.getByText('No per-app results for this run')).toBeTruthy();
  });

  it('closes from the back and close buttons', () => {
    const { onClose } = mount([]);
    fireEvent.click(screen.getByRole('button', { name: 'Back to Deploys' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close pane' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
