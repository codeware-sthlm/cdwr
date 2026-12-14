import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import type { ReviewFinding } from '@codeware/shared/util/agent-review';
import { cn } from '@codeware/shared/util/ui';
import { cva } from 'class-variance-authority';
import { CircleAlert } from 'lucide-react';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';

import type { FlowWaitRow } from '../../supabase';
import { HOUR_MS, MINUTE_MS, niceCeil } from '../format';
import type { DeskState } from '../state';
import {
  type FlowBar,
  type FlowFinding,
  type FlowGroup,
  type FlowView,
  GROUPS,
  flowView
} from '../view/flow';
import {
  GROUP_NAME,
  REASON_NAME,
  barTitle,
  dayMarks,
  durationText,
  findingAction,
  flowWidgets,
  hoursText,
  laneTitle,
  openFlowFindings,
  percentText,
  spanText,
  stockholmStamp,
  timeX,
  timelineShown,
  weekLabel
} from '../view/flow-page';
import { openFlowReviewFindings } from '../view/review';

import { PAD, Tip, barPath, centre, frame, tipLeft, useWidth } from './charts';
import { FindingChip } from './review';
import { Mark, card, headline } from './state-widget';
import { Loading, Nothing } from './states';

// The Flow tab of the Agent page: where tickets spent the last week and what that asks of you.
// The numbers come from view/flow.ts; this file draws them

type Props = {
  state: DeskState;
  now: Date;
  /** Opens Needs you */
  onNeeds: () => void;
  /** Opens a ticket's pane */
  onTicket: (id: string) => void;
  /** Dismisses a finding by id, as the review's findings are */
  onDismiss: (finding: string, note: string) => void;
};

// The phase groups' colours: queued is the desk's off grey, the rest its role colours and the merging violet
const tint = cva('', {
  variants: {
    group: {
      queued: 'bg-off',
      working: 'bg-planning',
      waiting: 'bg-orchestrating',
      review: 'bg-implementing',
      merging: 'bg-merging'
    }
  }
});

const fill = cva('', {
  variants: {
    group: {
      queued: 'fill-off',
      working: 'fill-planning',
      waiting: 'fill-orchestrating',
      review: 'fill-implementing',
      merging: 'fill-merging'
    }
  }
});

const Swatch = ({ group }: { group: FlowGroup }) => (
  <i
    className={cn(
      'inline-block size-2.5 flex-none rounded-xs',
      tint({ group })
    )}
  />
);

/** What the colours mean; the extras are the timeline's */
const Legend = ({
  groups = GROUPS,
  children
}: {
  groups?: readonly FlowGroup[];
  children?: ReactNode;
}) => (
  <ul
    className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs"
    aria-label="Legend"
  >
    {groups.map((g) => (
      <li key={g} className="flex items-center gap-1.5">
        <Swatch group={g} />
        {GROUP_NAME[g]}
      </li>
    ))}
    {children}
  </ul>
);

const CardHead = ({ title, note }: { title: string; note: string }) => (
  <h3 className="text-sm font-semibold">
    {title}{' '}
    <span className="text-muted-foreground ml-1 text-xs font-normal">
      {note}
    </span>
  </h3>
);

// ---------- Widgets ----------

const Widgets = ({ view, open }: { view: FlowView; open: FlowFinding[] }) => (
  <section
    aria-label="Flow figures"
    className="grid grid-cols-2 gap-2 md:gap-3 lg:grid-cols-4"
  >
    {flowWidgets(view, open).map((w) => (
      <Card
        key={w.id}
        className={card({ tone: w.tone })}
        data-flow-widget={w.id}
        data-tone={w.tone}
      >
        <div className="text-muted-foreground flex items-center gap-2 text-xs font-medium">
          {w.title}
          <Mark tone={w.tone} />
        </div>
        <div className={headline({ tone: w.tone })}>{w.value}</div>
        <p className="text-muted-foreground text-xs">{w.note}</p>
      </Card>
    ))}
  </section>
);

// ---------- Findings ----------

const Action = ({
  finding,
  onNeeds
}: {
  finding: FlowFinding;
  onNeeds: () => void;
}) => {
  const [copied, setCopied] = useState(false);
  const a = findingAction(finding);
  const run = () => {
    if (a.kind === 'needs') onNeeds();
    else if (a.kind === 'hours')
      document.getElementById('flow-hours')?.scrollIntoView?.({
        block: 'start'
      });
    else
      navigator.clipboard
        ?.writeText(a.text)
        .then(() => setCopied(true))
        .catch(() => setCopied(false));
  };
  return (
    <Button type="button" variant="outline" size="sm" onClick={run}>
      {a.kind === 'copy' && copied ? 'Copied' : a.label}
    </Button>
  );
};

/** A row of the card: a rule's finding, or one the daily review made about the flow */
type FindingRow =
  | { source: 'rule'; finding: FlowFinding }
  | { source: 'review'; finding: ReviewFinding };

const Findings = ({
  findings,
  reviewed,
  state,
  onNeeds,
  onDismiss
}: {
  findings: FlowFinding[];
  reviewed: ReviewFinding[];
  state: DeskState;
  onNeeds: () => void;
  onDismiss: Props['onDismiss'];
}) => {
  const can = state.controls.target !== null;
  const rows: FindingRow[] = [
    ...findings.map((finding) => ({ source: 'rule' as const, finding })),
    ...reviewed.map((finding) => ({ source: 'review' as const, finding }))
  ];
  return (
    <Card className="ring-border gap-0 py-0" data-flow-findings>
      <div className="px-4 py-3">
        <CardHead
          title="Findings"
          note="rules on the last 7 days and the daily review · each says what to do and why"
        />
      </div>
      {rows.length ? (
        <ul>
          {rows.map((row) => {
            const f = row.finding;
            const note = state.controls.dismissNotes.get(f.id);
            return (
              <li
                key={f.id}
                className="border-border flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-4 py-3"
                data-finding={f.id}
              >
                <CircleAlert
                  className={cn(
                    'size-4.5 flex-none',
                    row.source === 'review' && row.finding.severity === 'note'
                      ? 'text-muted-foreground'
                      : 'text-warn-text'
                  )}
                />
                <div className="min-w-0 flex-1 basis-64">
                  {row.source === 'rule' ? (
                    <>
                      <div className="text-sm font-medium">
                        {row.finding.title}
                      </div>
                      <div className="text-muted-foreground text-xs">
                        {row.finding.fix}
                      </div>
                      <div className="text-muted-foreground text-xs">
                        {row.finding.why}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {row.finding.key ?? row.finding.kind}
                        <FindingChip f={row.finding} />
                      </div>
                      <div className="text-muted-foreground text-xs">
                        {row.finding.fix}
                      </div>
                      {row.finding.evidence.map((line, n) => (
                        <div
                          key={`${n}`}
                          className="text-muted-foreground text-xs"
                        >
                          {line}
                        </div>
                      ))}
                    </>
                  )}
                  {note ? (
                    <div className="text-warn-text mt-1 text-xs">{note}</div>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  {row.source === 'rule' ? (
                    <Action finding={row.finding} onNeeds={onNeeds} />
                  ) : null}
                  {can ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-dismiss={f.id}
                      disabled={state.controls.dismissing.has(f.id)}
                      onClick={() => onDismiss(f.id, '')}
                    >
                      Dismiss
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="border-border text-muted-foreground border-t px-4 py-4 text-sm">
          Nothing holds tickets up
        </p>
      )}
    </Card>
  );
};

// ---------- Where the hours go, and why tickets waited ----------

const HoursCard = ({ view }: { view: FlowView }) => {
  const [hot, setHot] = useState<FlowGroup | null>(null);
  const total = view.hours.reduce((a, h) => a + h.hours, 0);
  let before = 0;
  const spans = view.hours.map((h) => {
    const mid = before + h.share / 2;
    before += h.share;
    return { ...h, mid };
  });
  const shown = spans.find((h) => h.group === hot);
  const stay = view.stays.find((s) => s.group === hot);
  return (
    <Card className="ring-border gap-3 px-4 py-4" id="flow-hours">
      <CardHead
        title="Where the hours go"
        note={`last 7 days · ${hoursText(total)} ticket hours`}
      />
      <div
        className="chart relative"
        onMouseLeave={() => setHot(null)}
        data-flow-hours
      >
        <div
          role="img"
          aria-label="Share of ticket hours per phase"
          className="flex h-8 gap-0.5 overflow-hidden rounded-md"
        >
          {spans
            .filter((h) => h.hours > 0)
            .map((h) => (
              <div
                key={h.group}
                className={cn(
                  'hit flex items-center overflow-hidden',
                  tint({ group: h.group })
                )}
                style={{ width: `${h.share * 100}%` }}
                onMouseEnter={() => setHot(h.group)}
              >
                {h.share >= 0.08 ? (
                  <span className="px-2 text-xs font-semibold">
                    {Math.round(h.share * 100)}%
                  </span>
                ) : null}
              </div>
            ))}
        </div>
        {shown ? (
          <Tip left={`${shown.mid * 100}%`} top={32}>
            <div className="mb-0.5 font-semibold">
              {GROUP_NAME[shown.group]}
            </div>
            <div>
              {hoursText(shown.hours)} · {percentText(shown.share)} of ticket
              time
            </div>
            <div className="text-muted-foreground">
              median stay {durationText(stay?.medianMs ?? null)} · slowest 10 %{' '}
              {durationText(stay?.p90Ms ?? null)}
            </div>
          </Tip>
        ) : null}
      </div>
      <Legend />
      <Table label="Hours per phase">
        <TableHeader>
          <TableRow>
            <TableHead>Phase</TableHead>
            <TableHead className="text-right">Hours</TableHead>
            <TableHead className="text-right">Median stay</TableHead>
            <TableHead className="text-right max-md:hidden">
              Slowest 10%
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {view.hours.map((h) => {
            const s = view.stays.find((x) => x.group === h.group);
            return (
              <TableRow key={h.group} data-phase={h.group}>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <Swatch group={h.group} />
                    {GROUP_NAME[h.group]}
                  </span>
                </TableCell>
                <TableCell className="text-right font-mono text-xs">
                  {hoursText(h.hours)}
                </TableCell>
                <TableCell className="text-right font-mono text-xs">
                  {durationText(s?.medianMs ?? null)}
                </TableCell>
                <TableCell className="text-right font-mono text-xs max-md:hidden">
                  {durationText(s?.p90Ms ?? null)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
};

const ReasonsCard = ({ view }: { view: FlowView }) => {
  const total = view.reasons.reduce((a, r) => a + r.hours, 0);
  const top = Math.max(1, ...view.reasons.map((r) => r.hours));
  return (
    <Card className="ring-border gap-3 px-4 py-4">
      <CardHead
        title="Why tickets waited on you"
        note={`${hoursText(total)} in 7 days`}
      />
      {view.reasons.length ? (
        <Table label="Reasons tickets waited on you">
          <TableHeader>
            <TableRow>
              <TableHead>Reason</TableHead>
              <TableHead>
                <span className="sr-only">Share</span>
              </TableHead>
              <TableHead className="text-right">Hours</TableHead>
              <TableHead className="text-right max-md:hidden">Times</TableHead>
              <TableHead className="text-right">Median</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.reasons.map((r) => (
              <TableRow key={r.reason} data-reason={r.reason}>
                <TableCell>{REASON_NAME[r.reason]}</TableCell>
                <TableCell className="w-1/4">
                  <div
                    className="bg-orchestrating h-2 rounded-xs"
                    style={{ width: `${Math.max((r.hours / top) * 100, 3)}%` }}
                  />
                </TableCell>
                <TableCell className="text-right font-mono text-xs">
                  {hoursText(r.hours)}
                </TableCell>
                <TableCell className="text-right font-mono text-xs max-md:hidden">
                  {r.count}
                </TableCell>
                <TableCell className="text-right font-mono text-xs">
                  {durationText(r.medianMs)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <Nothing title="Nothing waited on you in 7 days" />
      )}
      <p className="text-muted-foreground text-xs">
        Sorted by the agent&apos;s gate comment until gates record their kind.
        Approved plans waiting for a run count as queued, not as yours.
      </p>
    </Card>
  );
};

// ---------- Timeline ----------

const ROW = 24;
const HEAD = 24;
const GAP = 8;
const MIN_WIDTH = 672;
const SHOWN = 12;

type TimelineTip = {
  left: number;
  top: number;
  title: string;
  lines: string[];
};

const Timeline = ({
  view,
  waits,
  now,
  onTicket
}: {
  view: FlowView;
  waits: readonly FlowWaitRow[];
  now: Date;
  onTicket: (id: string) => void;
}) => {
  const [all, setAll] = useState(false);
  const [row, setRow] = useState<number | null>(null);
  const [tip, setTip] = useState<TimelineTip | null>(null);
  const [measure, outer] = useWidth();
  const scroller = useRef<HTMLDivElement | null>(null);
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      scroller.current = el;
      measure(el);
    },
    [measure]
  );
  const rows = timelineShown(view.rows, all, SHOWN);
  const W = Math.max(outer ?? 0, MIN_WIDTH);
  const y0 = HEAD + 2 * ROW + GAP;
  const H = y0 + rows.length * ROW;
  const x = (t: number) => timeX(t, now, W);

  // Opens at now, the right end, where a phone's narrow window would otherwise start a week ago
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [W]);

  const show = (at: number, y: number, title: string, lines: string[]) => {
    const el = scroller.current;
    if (!el) return;
    const left = el.offsetLeft - el.scrollLeft + at;
    const edge = 130;
    setTip({
      left: Math.min(
        el.offsetLeft + el.clientWidth - edge,
        Math.max(el.offsetLeft + edge, left)
      ),
      top: el.offsetTop + y,
      title,
      lines
    });
  };
  const hide = () => {
    setTip(null);
    setRow(null);
  };

  const barRect = (b: { start: number; end: number }) => {
    const x1 = x(b.start);
    return { x: x1, width: Math.max(3, x(b.end) - x1) };
  };

  return (
    <Card className="ring-border gap-3 px-4 py-4" data-flow-timeline>
      <CardHead
        title="Timeline"
        note="last 7 days · newest first · a row opens the ticket"
      />
      <Legend>
        <li className="flex items-center gap-1.5">
          <i className="bg-muted inline-block size-2.5 flex-none rounded-xs" />
          night 22–07
        </li>
        <li className="flex items-center gap-1.5">
          <i className="bg-foreground inline-block size-2 flex-none rounded-full" />
          done
        </li>
      </Legend>
      <div className="chart relative" onMouseLeave={hide}>
        <div className="flex">
          <div className="w-20 flex-none">
            <div style={{ height: HEAD }} />
            <div className="text-muted-foreground flex h-6 items-center text-xs">
              NUC
            </div>
            <div className="text-muted-foreground flex h-6 items-center text-xs">
              attended
            </div>
            <div style={{ height: GAP }} />
            {rows.map((r, n) => (
              <button
                key={r.ticket}
                type="button"
                data-ticket={r.ticket}
                className={cn(
                  'hover:text-foreground flex h-6 w-full cursor-pointer items-center font-mono text-xs',
                  row === n && 'text-foreground'
                )}
                onClick={() => onTicket(r.ticket)}
                onMouseEnter={() => setRow(n)}
              >
                {r.ticket}
              </button>
            ))}
          </div>
          <div ref={ref} className="min-w-0 flex-1 overflow-x-auto">
            <svg
              width={W}
              height={H}
              viewBox={`0 0 ${W} ${H}`}
              role="img"
              aria-label="Timeline of the last 7 days: the NUC's and the attended sessions, then a row per ticket"
            >
              {view.nights.map((n) => (
                <rect
                  key={n.start}
                  className="fill-muted/60"
                  x={x(n.start)}
                  y={0}
                  width={x(n.end) - x(n.start)}
                  height={H}
                />
              ))}
              {dayMarks(now).map((d) =>
                x(d.at) < W - 56 ? (
                  <text
                    key={d.at}
                    className="fill-muted-foreground font-mono"
                    fontSize="10"
                    x={x(d.at) + 4}
                    y={16}
                  >
                    {d.label}
                  </text>
                ) : null
              )}
              <text
                className="fill-muted-foreground font-mono"
                fontSize="10"
                x={W - 6}
                y={16}
                textAnchor="end"
              >
                now
              </text>
              {(['nuc', 'attended'] as const).map((lane, i) =>
                view.lanes[lane].map((s) => {
                  const r = barRect(s);
                  return (
                    <rect
                      key={`${lane}-${s.start}-${s.host}`}
                      className={cn(
                        'hit',
                        lane === 'nuc'
                          ? 'fill-planning'
                          : 'fill-muted-foreground'
                      )}
                      x={r.x}
                      y={HEAD + i * ROW + 6}
                      width={r.width}
                      height={ROW - 12}
                      rx={2}
                      onMouseEnter={() =>
                        show(
                          r.x + r.width / 2,
                          HEAD + i * ROW,
                          laneTitle(lane, s),
                          [spanText(s, false, now)]
                        )
                      }
                    />
                  );
                })
              )}
              <line
                className="stroke-border"
                x1={0}
                x2={W}
                y1={y0 - GAP / 2}
                y2={y0 - GAP / 2}
              />
              {rows.map((r, n) => {
                const y = y0 + n * ROW;
                return (
                  <g key={r.ticket}>
                    <rect
                      className={cn(
                        'hit cursor-pointer',
                        row === n ? 'fill-muted/60' : 'fill-transparent'
                      )}
                      x={0}
                      y={y}
                      width={W}
                      height={ROW}
                      onMouseEnter={() => setRow(n)}
                      onClick={() => onTicket(r.ticket)}
                    />
                    {r.bars.map((b: FlowBar) => {
                      const g = barRect(b);
                      const t = barTitle(r.ticket, b, waits);
                      return (
                        <rect
                          key={`${b.group}-${b.start}`}
                          className={cn(
                            'hit cursor-pointer',
                            fill({ group: b.group })
                          )}
                          x={g.x}
                          y={y + 5}
                          width={g.width}
                          height={ROW - 10}
                          rx={2}
                          onMouseEnter={() => {
                            setRow(n);
                            show(g.x + g.width / 2, y, t.title, [
                              t.detail
                                ? `${t.detail} · ${spanText(b, b.open, now)}`
                                : spanText(b, b.open, now),
                              'click opens the ticket'
                            ]);
                          }}
                          onClick={() => onTicket(r.ticket)}
                        />
                      );
                    })}
                    {r.done !== null ? (
                      <circle
                        className="hit fill-foreground cursor-pointer"
                        cx={x(r.done)}
                        cy={y + ROW / 2}
                        r={3.5}
                        onMouseEnter={() => {
                          setRow(n);
                          show(x(r.done ?? 0), y, `${r.ticket} · done`, [
                            stockholmStamp(r.done ?? 0),
                            'click opens the ticket'
                          ]);
                        }}
                        onClick={() => onTicket(r.ticket)}
                      />
                    ) : null}
                  </g>
                );
              })}
              <line
                className="stroke-muted-foreground"
                strokeDasharray="2 3"
                x1={W - 1}
                x2={W - 1}
                y1={HEAD - 6}
                y2={H}
              />
            </svg>
          </div>
        </div>
        {tip ? (
          <Tip left={tip.left} top={tip.top}>
            <div className="font-semibold">{tip.title}</div>
            {tip.lines.map((l, i) => (
              <div key={l} className={cn(i > 0 && 'text-muted-foreground')}>
                {l}
              </div>
            ))}
          </Tip>
        ) : null}
      </div>
      {view.rows.length > SHOWN ? (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setAll(!all)}
          >
            {all ? 'Show fewer' : `Show all ${view.rows.length} tickets`}
          </Button>
        </div>
      ) : null}
      {view.rows.length === 0 ? (
        <Nothing title="No ticket moved in the last 7 days" />
      ) : null}
    </Card>
  );
};

// ---------- Week by week ----------

const CHART_HEIGHT = 200;
const RIGHT = 36;

const WeekChart = ({ view }: { view: FlowView }) => {
  const [ref, width] = useWidth();
  const [hot, setHot] = useState<number | null>(null);
  const weeks = view.weeks;
  const max = niceCeil(Math.max(1, ...weeks.map((w) => w.done)));
  const leadMax = niceCeil(
    Math.max(1, ...weeks.map((w) => (w.leadMs ?? 0) / HOUR_MS))
  );
  const f =
    width === null
      ? null
      : frame(weeks.length, width - RIGHT, CHART_HEIGHT, max);
  const lead = (ms: number) => (ms / HOUR_MS / leadMax) * max;
  const points = f
    ? weeks.flatMap((w, n) =>
        w.leadMs === null
          ? []
          : [{ n, x: centre(f, n), y: f.y(lead(w.leadMs)) }]
      )
    : [];
  const week = hot === null ? null : weeks[hot];
  return (
    <Card className="ring-border gap-3 px-4 py-4" data-flow-weeks>
      <CardHead
        title="Week by week"
        note="tickets done and median ready → Done"
      />
      <ul
        className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs"
        aria-label="Legend"
      >
        <li className="flex items-center gap-1.5">
          <i className="bg-off inline-block size-2.5 flex-none rounded-xs" />
          tickets done
        </li>
        <li className="flex items-center gap-1.5">
          <i className="bg-foreground inline-block h-0.5 w-3.5 flex-none" />
          median ready → Done
        </li>
      </ul>
      <div
        className="chart relative min-w-0"
        ref={ref}
        onMouseLeave={() => setHot(null)}
      >
        {f ? (
          <svg
            className="w-full overflow-visible"
            viewBox={`0 0 ${f.W + RIGHT} ${f.H}`}
            height={f.H}
            role="img"
            aria-label="Tickets done per week and the median time from ready to Done"
          >
            {[0, max / 2, max].map((t) => (
              <g key={t}>
                <line
                  className={
                    t === 0
                      ? 'stroke-muted-foreground opacity-50'
                      : 'stroke-border'
                  }
                  x1={PAD.l}
                  x2={f.W - PAD.r}
                  y1={f.y(t)}
                  y2={f.y(t)}
                />
                <text
                  className="fill-muted-foreground font-mono"
                  fontSize="10"
                  x={PAD.l - 6}
                  y={f.y(t) + 3}
                  textAnchor="end"
                >
                  {t}
                </text>
                <text
                  className="fill-muted-foreground font-mono"
                  fontSize="10"
                  x={f.W - PAD.r + 6}
                  y={f.y(t) + 3}
                >
                  {(t / max) * leadMax} h
                </text>
              </g>
            ))}
            {weeks.map((w, n) => {
              const x0 = PAD.l + f.band * n;
              return (
                <g key={w.start}>
                  <rect
                    className="hit peer cursor-default fill-transparent"
                    x={x0}
                    y={PAD.t}
                    width={f.band}
                    height={f.plotH}
                    onMouseEnter={() => setHot(n)}
                  />
                  <rect
                    className={hot === n ? 'fill-muted' : 'fill-transparent'}
                    x={x0}
                    y={PAD.t}
                    width={f.band}
                    height={f.plotH}
                  />
                  {w.done ? (
                    <path
                      className="fill-off"
                      d={barPath(
                        centre(f, n) - f.bw / 2,
                        f.bw,
                        f.y(w.done),
                        f.bottom
                      )}
                    />
                  ) : null}
                  <text
                    className="fill-muted-foreground font-mono"
                    fontSize="10"
                    x={centre(f, n)}
                    y={f.H - 5}
                    textAnchor="middle"
                  >
                    {weekLabel(w.start)}
                  </text>
                </g>
              );
            })}
            {points.length > 1 ? (
              <polyline
                className="stroke-foreground fill-none"
                strokeWidth="2"
                points={points.map((p) => `${p.x},${p.y}`).join(' ')}
              />
            ) : null}
            {points.map((p) => (
              <circle
                key={p.n}
                className="fill-card stroke-foreground"
                strokeWidth="2"
                cx={p.x}
                cy={p.y}
                r={3}
              />
            ))}
          </svg>
        ) : null}
        {f && week && hot !== null ? (
          <Tip
            left={tipLeft(f, hot, f.W, 70)}
            top={Math.max(0, f.y(week.done) - 2)}
          >
            <div className="font-semibold">
              Week of {weekLabel(week.start)}
              {hot === weeks.length - 1 ? ' (so far)' : ''}
            </div>
            <div>
              {week.done} {week.done === 1 ? 'ticket' : 'tickets'} done
            </div>
            <div className="text-muted-foreground">
              median ready → Done {durationText(week.leadMs)}
            </div>
          </Tip>
        ) : null}
      </div>
    </Card>
  );
};

// ---------- The tab ----------

/** The Flow tab: the figures, the findings, the hours and the waits, the timeline and the weeks */
export const FlowBody = ({
  state,
  now,
  onNeeds,
  onTicket,
  onDismiss
}: Props) => {
  const flow = state.data.flow;
  // The numbers move by the minute, so the view is worked out once a minute, not on every render
  const minute = Math.floor(now.getTime() / MINUTE_MS);
  const at = useMemo(() => new Date(minute * MINUTE_MS), [minute]);
  const view = useMemo(() => (flow ? flowView(flow, at) : null), [flow, at]);
  const reviewed = openFlowReviewFindings(
    state.data.reviews,
    state.data.dismissals
  );
  // The review's findings stand without the flow views: they still show above an empty or failed read
  const withReviewed = (empty: ReactNode) =>
    reviewed.length ? (
      <div className="flex min-w-0 flex-col gap-3 md:gap-4" data-flow>
        <Findings
          findings={[]}
          reviewed={reviewed}
          state={state}
          onNeeds={onNeeds}
          onDismiss={onDismiss}
        />
        {empty}
      </div>
    ) : (
      empty
    );
  if (!flow || !view)
    return state.errors.has('flow') ? (
      withReviewed(
        <Nothing title="The flow data couldn't load from Supabase." />
      )
    ) : (
      <Loading />
    );
  if (!flow.segments.length && !flow.waits.length)
    return withReviewed(
      <Nothing title="No flow data yet">
        Stays and waits appear once the flow views hold tickets.
      </Nothing>
    );
  const open = openFlowFindings(view.findings, state.data.dismissals);
  return (
    <div className="flex min-w-0 flex-col gap-3 md:gap-4" data-flow>
      <Widgets view={view} open={open} />
      <Findings
        findings={open}
        reviewed={reviewed}
        state={state}
        onNeeds={onNeeds}
        onDismiss={onDismiss}
      />
      <div className="grid gap-3 md:gap-4 xl:grid-cols-2">
        <HoursCard view={view} />
        <ReasonsCard view={view} />
      </div>
      <Timeline view={view} waits={flow.waits} now={at} onTicket={onTicket} />
      <WeekChart view={view} />
    </div>
  );
};
