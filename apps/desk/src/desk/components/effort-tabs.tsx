import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import type { ReactNode } from 'react';

import { ROLES, SHIP_DAYS } from '../constants';
import { NONE, dayLabel, mtok, tidy, usd } from '../format';
import { shipped } from '../model';
import {
  type TicketCost,
  perTicketAverage,
  spendDays,
  spendStats,
  ticketCosts,
  tokenTotals,
  unattributedTotal
} from '../spend';
import type { DeskState } from '../state';
import { isTicketId } from '../view/ids';

import { ROLE_BG, ShippedChart, SpendChart } from './charts';
import { IdLink } from './links';
import { Loading, Nothing } from './states';

// The Effort and Shipped tabs of the Agent page: what the agent closed, and what it cost

type BodyProps = { state: DeskState; now: Date };

const CHART_HEIGHT = 200;

/** A small muted note under a section */
const Rule = ({ children }: { children: ReactNode }) => (
  <p className="text-xs text-muted-foreground">{children}</p>
);

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-2">
    <h3 className="text-sm font-medium">{title}</h3>
    {children}
  </section>
);

/** A bold figure over a muted label */
const Stat = ({ value, label }: { value: string | number; label: string }) => (
  <div className="grid gap-0.5">
    <b className="text-lg leading-none font-semibold tabular-nums">{value}</b>
    <span className="text-xs text-muted-foreground">{label}</span>
  </div>
);

const Stats = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap gap-x-5 gap-y-2">{children}</div>
);

/** A table of cells in a card: the first column on the left, the figures right-aligned */
const Figures = ({
  label,
  head,
  rows
}: {
  label: string;
  head: readonly string[];
  rows: readonly (readonly ReactNode[])[];
}) => (
  <Card className="gap-0 py-0 ring-border">
    <Table label={label}>
      <TableHeader>
        <TableRow>
          {head.map((h, k) => (
            <TableHead
              key={h}
              className={`text-muted-foreground ${k ? 'text-right' : ''}`}
            >
              {h}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, n) => (
          <TableRow key={n}>
            {r.map((c, k) => (
              <TableCell
                key={k}
                className={`tabular-nums ${k ? 'text-right' : ''}`}
              >
                {c}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  </Card>
);

// ---------- Closed ----------

/** The closed tickets not read: still loading, or the read failed */
const ClosedUnread = ({ state }: Pick<BodyProps, 'state'>) =>
  state.errors.has('list:completed') ? (
    <Nothing title="The closed tickets couldn't load from Linear." />
  ) : (
    <Loading />
  );

export const ShippedBody = ({ state, now }: BodyProps) => {
  // The totals and the chart count the closed tickets, so they wait for the first read
  if (state.data.closed === null) return <ClosedUnread state={state} />;
  const s = shipped(state.data.closed, now);
  const daysWith = s.days.filter((d) => d.items.length).reverse();
  return (
    <div className="flex flex-col gap-4">
      <Stats>
        <Stat value={s.total} label={`last ${SHIP_DAYS} days`} />
        <Stat value={s.week} label="last 7 days" />
      </Stats>
      <Card className="px-4 py-3 ring-border">
        <ShippedChart days={s.days} height={CHART_HEIGHT} />
      </Card>
      {daysWith.length ? (
        daysWith.map((d) => (
          <Group key={d.key} title={`${dayLabel(d.key)} · ${d.items.length}`}>
            <ul className="flex flex-col gap-1 text-sm">
              {d.items.map((i) => (
                <li key={i.id} className="flex items-baseline gap-2">
                  <IdLink id={i.id} />
                  <span className="min-w-0 wrap-anywhere">{i.title}</span>
                </li>
              ))}
            </ul>
          </Group>
        ))
      ) : (
        <Nothing
          title={`No agent ticket closed in the last ${SHIP_DAYS} days.`}
        />
      )}
      <Rule>
        Tickets that carried an agent label when they closed, by the day they
        closed.
      </Rule>
    </div>
  );
};

// ---------- Spend, cost per ticket ----------

const Legend = () => (
  <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted-foreground">
    {ROLES.map((r) => (
      <span key={r} className="inline-flex items-center gap-1.5">
        <i
          className={`inline-block size-2.5 rounded-xs ${ROLE_BG[r]}`}
          aria-hidden="true"
        ></i>
        {r}
      </span>
    ))}
  </div>
);

const HBars = ({ rows }: { rows: readonly TicketCost[] }) => {
  const top = Math.max(1, ...rows.map((r) => r.total));
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      {rows.map((r) => {
        const roles = ROLES.filter((k) => r[k] > 0);
        return (
          <div
            className="flex items-center gap-2"
            key={r.i.id}
            title={
              `${r.i.id}: ` +
              ROLES.map((k) => `${k} ${usd(r[k], 2)}`).join(', ')
            }
          >
            <span className="w-20 flex-none">
              <IdLink id={r.i.id} />
            </span>
            <span
              className="flex h-2.5 min-w-0 flex-1 gap-0.5"
              aria-hidden="true"
            >
              {roles.map((k, n) => (
                <i
                  key={k}
                  className={`block h-full min-w-0 ${ROLE_BG[k]} ${n === roles.length - 1 ? 'rounded-r-sm' : ''}`}
                  style={{ width: `${(r[k] / top) * 100}%` }}
                ></i>
              ))}
            </span>
            <b className="w-16 flex-none text-right font-semibold tabular-nums">
              {usd(r.total)}
            </b>
          </div>
        );
      })}
    </div>
  );
};

type Usage = NonNullable<DeskState['data']['usage']>;

const pct = (a: number, b: number): string =>
  b ? Math.round((a / b) * 100) + '%' : NONE;

const TicketCosts = ({
  usage,
  rows
}: {
  usage: Usage;
  rows: readonly TicketCost[];
}) => (
  <>
    {rows.length ? (
      <HBars rows={rows} />
    ) : (
      <Nothing
        title={`No agent ticket closed in the last ${SHIP_DAYS} days has usage recorded.`}
      />
    )}
    <Group title="Every ticket with usage">
      <Figures
        label="Every ticket with usage"
        head={['Ticket', ...ROLES, 'Total', 'Output', 'Cache read']}
        rows={usage.tickets.map((t) => [
          isTicketId(t.ticket) ? <IdLink id={t.ticket} /> : tidy(t.ticket),
          ...ROLES.map((r) => usd(t[r], 2)),
          usd(t.total, 2),
          mtok(t.output),
          mtok(t.cacheRead)
        ])}
      />
    </Group>
    <Rule>
      Closed agent tickets from the last {SHIP_DAYS} days, by the API-equivalent
      cost of sessions on their branch over the last {usage.windowDays} days.
      Work before that window isn&apos;t counted.
    </Rule>
  </>
);

const Knob = ({ term, children }: { term: ReactNode; children: ReactNode }) => (
  <li className="grid gap-0.5">
    <b className="text-sm font-semibold">{term}</b>
    <span className="text-xs text-muted-foreground">{children}</span>
  </li>
);

const Spend = ({
  usage,
  days,
  perTicket
}: {
  usage: Usage;
  days: ReturnType<typeof shipped>['days'];
  perTicket: number | null;
}) => {
  const s = spendStats(usage, days);
  const tok = tokenTotals(usage.models);
  const unattributed = unattributedTotal(usage);
  return (
    <>
      <Stats>
        <Stat value={usd(s.total)} label={`last ${SHIP_DAYS} days`} />
        <Stat value={usd(s.week)} label="last 7 days" />
        <Stat value={usd(perTicket)} label="per closed ticket" />
        <Stat
          value={pct(tok.cacheRead, tok.all)}
          label="of tokens are cache reads"
        />
        <Stat value={pct(unattributed, usage.total)} label="unattributed" />
      </Stats>
      <Card className="px-4 py-3 ring-border">
        <SpendChart days={spendDays(usage, days)} height={CHART_HEIGHT} />
      </Card>
      <Group title="By model">
        <Figures
          label="By model"
          head={[
            'Model',
            'Cost',
            'Output',
            'Cache read',
            'Cache write',
            'Input'
          ]}
          rows={usage.models
            .slice()
            .sort((a, b) => b.cost - a.cost)
            .map((m) => [
              m.model,
              usd(m.cost, 2),
              mtok(m.output),
              mtok(m.cacheRead),
              mtok(m.cacheWrite),
              mtok(m.input)
            ])}
        />
      </Group>
      <Group title="What moves it">
        <ul className="flex flex-col gap-2">
          <Knob term="Model per role">
            Fable 5.1 costs 2.5× Opus 5.5 per token; the orchestrator runs on
            whatever the session uses, the implementer on Sonnet.
          </Knob>
          <Knob term="Session length">
            Every turn re-reads the conversation as cache reads, so a long
            session grows roughly with its square. <code>/clear</code> between
            tickets and compaction between steps cut it.
          </Knob>
          <Knob term={<code>AGENT_QUEUE_BUDGET_USD</code>}>
            Caps one planning run (default 5). A run that hits it shows as{' '}
            <code>cap</code> on the scheduler.
          </Knob>
          <Knob
            term={
              <>
                <code>AGENT_QUEUE_IMPLEMENT_BUDGET_USD</code> and the daily cap
              </>
            }
          >
            A session the scheduler starts stops at $15, and these sessions stop
            launching for the day at $40 (
            <code>AGENT_QUEUE_IMPLEMENT_CAP_USD</code>).
          </Knob>
          <Knob term="Run interval">
            Idle runs start no model, so the interval only matters when
            there&apos;s something to plan.
          </Knob>
        </ul>
      </Group>
      <Group title="Per day">
        <Figures
          label="Per day"
          head={['Day', ...ROLES, 'Total']}
          rows={s.days
            .filter((d) => d.total)
            .reverse()
            .map((d) => [
              dayLabel(d.key),
              ...ROLES.map((r) => usd(d[r], 2)),
              usd(d.total, 2)
            ])}
        />
      </Group>
      <Rule>
        API-equivalent cost of the local Claude Code transcripts of this repo
        and its worktrees, at prices from {usage.pricesDate}. Nothing is billed
        on Max; the cost is the weight the allowance follows. Planning is the
        scheduled planner; implementing is subagents; orchestrating is every
        other session; chat is the desk's chat threads. Planning runs on{' '}
        <code>origin/main</code>, so its cost is never tied to a ticket.
        {usage.unpriced.length
          ? ` Not priced, left out: ${usage.unpriced.join(', ')}.`
          : ''}{' '}
        Updated {usage.updated}.
      </Rule>
    </>
  );
};

/** Cost per closed ticket, then the spend per day and model, from one usage table */
export const EffortBody = ({ state, now }: BodyProps) => {
  const { usage, closed } = state.data;
  if (!usage && state.errors.has('usage'))
    return <Nothing title="The usage table couldn't load from Supabase." />;
  // The costs and the per-ticket average need both reads
  if (closed === null) return <ClosedUnread state={state} />;
  if (!usage) return <Loading />;
  const { days } = shipped(closed, now);
  const rows = ticketCosts(usage, days);
  return (
    <div className="flex flex-col gap-4">
      <Legend />
      <TicketCosts usage={usage} rows={rows} />
      <Spend usage={usage} days={days} perTicket={perTicketAverage(rows)} />
    </div>
  );
};
