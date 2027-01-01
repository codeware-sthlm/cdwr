import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { shortAge } from '@codeware/shared/util/platform-problems';

import { NONE, dayTime, elapsed, plural, usd } from '../format';
import type { Model } from '../model';
import {
  type HostPane as HostPaneView,
  type RunPane as RunPaneView,
  runOpen
} from '../view/agent';

import { percent } from './capacity';
import { DetailPane } from './detail-pane';
import {
  type HealthActions,
  HealthChecks,
  MacPanel,
  MacToday,
  NucRow,
  Versions
} from './health';
import { StatusBadge } from './status-badge';
import { Section } from './ticket-pane';

const STEP_MARK = { done: '✓', now: '→', next: '·' } as const;

const Facts = ({ rows }: { rows: readonly [string, string][] }) => (
  <dl className="grid grid-cols-3 gap-x-3 gap-y-1.5 text-xs">
    {rows.map(([label, value]) => (
      <div key={label} className="col-span-3 grid grid-cols-subgrid">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="col-span-2 min-w-0 wrap-anywhere">{value}</dd>
      </div>
    ))}
  </dl>
);

/** The pane of a run on the Runs tab: what it did, its ticket's plan steps and that ticket's spend */
export const RunPane = ({
  pane,
  now,
  onClose,
  onTicket
}: {
  pane: RunPaneView;
  now: Date;
  onClose: () => void;
  /** Opens the ticket's pane on the Queue page */
  onTicket: (id: string) => void;
}) => {
  const r = pane.run;
  const at = now.getTime();
  return (
    <DetailPane
      label={`Run ${r.when}`}
      header={
        <>
          <StatusBadge tone={r.tone}>{r.outcome}</StatusBadge>
          <span className="font-mono text-xs text-muted-foreground">
            {r.when}
          </span>
        </>
      }
      title={r.ticket ? `${r.outcome} · ${r.ticket}` : r.outcome}
      actions={
        r.ticket ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-ticket={r.ticket}
            onClick={() => r.ticket && onTicket(r.ticket)}
          >
            Open {r.ticket}
          </Button>
        ) : null
      }
      onClose={onClose}
    >
      <Section title="Run">
        <Facts
          rows={[
            ['Detail', r.detail || NONE],
            ['Started', r.startedAt === null ? NONE : dayTime(r.startedAt, at)],
            [
              'Finished',
              r.finishedAt !== null
                ? dayTime(r.finishedAt, at)
                : runOpen(r, now)
                  ? 'still running'
                  : 'not recorded'
            ],
            ['Took', r.durationMs === null ? NONE : elapsed(r.durationMs)]
          ]}
        />
      </Section>
      <Section title="Plan steps">
        {pane.steps ? (
          <ol className="flex flex-col gap-1 text-xs" data-section="steps">
            {pane.steps.map((s, n) => (
              <li key={n} className="flex gap-2" data-mark={s.mark}>
                <span className="w-3 flex-none font-mono text-muted-foreground">
                  {STEP_MARK[s.mark]}
                </span>
                <span className="min-w-0">{s.text}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-xs text-muted-foreground">
            {r.ticket
              ? `The desk holds no plan steps for ${r.ticket}; open it to read them.`
              : 'The run worked on no ticket.'}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          The ticket&apos;s steps as they stand now: the runs table records no
          steps per run.
        </p>
      </Section>
      <Section title="Cost">
        <p className="text-xs" data-section="cost">
          {r.costUsd === null
            ? 'This run records no cost.'
            : r.turns === null
              ? usd(r.costUsd, 2)
              : `${usd(r.costUsd, 2)} in ${plural(r.turns, 'turn', 'turns')}`}
        </p>
        {pane.ticketCost ? (
          <p className="text-xs" data-section="ticket-cost">
            {r.costUsd !== null && pane.ticketCost.runs > 1
              ? `${usd(r.costUsd, 2)} of ${usd(pane.ticketCost.total, 2)}`
              : usd(pane.ticketCost.total, 2)}{' '}
            for {r.ticket} over {plural(pane.ticketCost.runs, 'run', 'runs')} in
            the last {pane.ticketCost.days} days
          </p>
        ) : null}
        <p className="text-xs" data-section="usage">
          {pane.spend === null
            ? 'No usage is recorded for this run’s ticket.'
            : `${usd(pane.spend)} for ${r.ticket} over the last ${pane.spendDays} days`}
        </p>
        <p className="text-xs text-muted-foreground">
          The usage figure is simulated on Max. The run figures are what the
          runs recorded.
        </p>
      </Section>
    </DetailPane>
  );
};

/** The pane of a host on the Hosts tab: its figures and heartbeat, and for the NUC the health checks and versions */
export const HostPane = ({
  pane,
  m,
  now,
  onClose,
  onProblem
}: {
  pane: HostPaneView;
  m: Model;
  now: Date;
  onClose: () => void;
  onProblem: HealthActions['problem'];
}) => {
  const h = pane.host;
  return (
    <DetailPane
      label={`Host ${h.id}`}
      header={
        <>
          <StatusBadge tone={h.tone}>{h.state}</StatusBadge>
          {h.ageMin === null ? null : (
            <span className="text-xs text-muted-foreground">
              heartbeat {shortAge(h.ageMin)} ago
            </span>
          )}
        </>
      }
      title={h.id}
      actions={null}
      onClose={onClose}
    >
      {h.kind === 'nuc' ? (
        <>
          <Section title="Metrics">
            {pane.figures.length ? (
              <dl
                className="grid grid-cols-3 gap-x-3 gap-y-1.5 text-xs"
                data-section="metrics"
              >
                {pane.figures.map((f) => (
                  <div
                    key={f.label}
                    className="col-span-3 grid grid-cols-subgrid"
                    data-over={f.over ? '' : undefined}
                  >
                    <dt className="text-muted-foreground">{f.label}</dt>
                    <dd
                      className={
                        f.over
                          ? 'col-span-2 font-mono text-warn-text'
                          : 'col-span-2 font-mono'
                      }
                    >
                      {percent(f.share)}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-xs text-muted-foreground">No sample yet.</p>
            )}
            {pane.intervalMin === null ? null : (
              <p className="text-xs text-muted-foreground">
                A sample every {Math.round(pane.intervalMin)} min.
              </p>
            )}
          </Section>
          <NucRow m={m} />
          <HealthChecks m={m} now={now} onProblem={onProblem} />
          <Versions m={m} />
        </>
      ) : (
        <>
          <MacPanel m={m} />
          <MacToday m={m} />
        </>
      )}
    </DetailPane>
  );
};
