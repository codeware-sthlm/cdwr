import { buttonVariants } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import type { ReactNode } from 'react';

import { SESSION_ATTENDED_MIN, SESSION_HANDBACK_MIN } from '../constants';
import { ageText, hhmm, plural, runTime, usd } from '../format';
import {
  type HandBackState,
  type HealthCheck,
  problemId,
  problemOf
} from '../live';
import type { Model, VersionState } from '../model';
import type { NotifyLevel } from '../types';
import {
  CAP_RANGE,
  LIMIT_RANGE,
  MUTE_CHOICES,
  type MuteChoice,
  NOTIFY_CHOICES,
  busy,
  muteEndText
} from '../view/controls';
import { health } from '../view/header';
import type { StatusTone } from '../view/queue';

import { percent } from './capacity';
import { ChoiceGroup, CmdButton, ControlStatus, Stepper } from './controls';
import { StatusBadge } from './status-badge';

// The Agent page's controls, hosts, versions and health checks; the queue's controls show when the
// desk has a control token. The Scheduler tab and the host pane draw them.

/** What the controls' and checks' buttons do */
export type HealthActions = {
  /** A failing check's link to the problem card that explains it */
  problem: (id: string) => void;
  /** The scheduler row's buttons: open the Agent page's Scheduler, Timers or Runs tab */
  tab: (tab: 'scheduler' | 'timers' | 'runs') => void;
  pause: (kind: 'pause' | 'resume') => void;
  run: () => void;
  step: (control: 'limit' | 'cap', delta: number) => void;
  apply: (control: 'limit' | 'cap') => void;
  notifyLevel: (level: NotifyLevel) => void;
  notifyMute: (mute: MuteChoice) => void;
  notify: () => void;
};

/** The classes of a control button: the shadcn outline button, for the buttons the controls draw */
export const CONTROL_BUTTON = buttonVariants({
  variant: 'outline',
  size: 'sm'
});

const LABEL =
  'text-muted-foreground font-mono text-xs font-medium tracking-widest uppercase';
const ROW =
  'border-border flex items-start justify-between gap-4 border-t py-3 first:border-t-0 first:pt-0';
const MAIN = 'flex min-w-0 flex-col gap-0.5 text-sm';
const LINE = 'text-muted-foreground text-xs';
const MONO_TEXT =
  'text-muted-foreground font-mono text-xs wrap-anywhere bg-transparent p-0';
const BOX = 'flex flex-col gap-2 rounded-lg border px-4 py-3';

const Chip = ({ text, tone }: { text: string; tone: StatusTone }) => (
  <StatusBadge tone={tone}>{text}</StatusBadge>
);

/** A host's dot; `kind` is a verdict or `mac`, anything else is the healthy green */
const DOT: Record<string, string> = {
  bad: 'bg-bad',
  stale: 'bg-off',
  mac: 'bg-info'
};

const HostDot = ({ kind, className }: { kind: string; className?: string }) => (
  <i
    className={cn(
      'cap-dot size-2 flex-none rounded-full',
      kind,
      DOT[kind] ?? 'bg-ok',
      className
    )}
    aria-hidden="true"
  ></i>
);

const HostHead = ({
  kind,
  name,
  children
}: {
  kind: string;
  name: string;
  children?: ReactNode;
}) => (
  <div className="flex min-w-0 items-center gap-2">
    <HostDot kind={kind} />
    <b className="cap-name font-mono text-sm font-semibold">{name}</b>
    {children}
  </div>
);

const Sub = ({ children }: { children: ReactNode }) => (
  <p className="text-muted-foreground text-xs">{children}</p>
);

const Section = ({
  label,
  src,
  children
}: {
  label: string;
  src?: string;
  children: ReactNode;
}) => (
  <Card className="ring-border gap-3 px-4 py-4" data-section={label}>
    <div className="flex items-center justify-between gap-2">
      <h2 className={cn('cap-label', LABEL)}>{label}</h2>
      {src ? <span className={LABEL}>{src}</span> : null}
    </div>
    {children}
  </Card>
);

// ---------- Controls ----------

const ControlRow = ({
  title,
  line,
  value,
  warn = false,
  actions
}: {
  title: string;
  line: string;
  value: string;
  warn?: boolean;
  actions?: ReactNode;
}) => (
  <div className={ROW}>
    <div className={MAIN}>
      <b>{title}</b>
      <span className={LINE}>{line}</span>
      {actions ? (
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {actions}
        </span>
      ) : null}
    </div>
    <b
      className={cn(
        'pf-val flex-none font-mono text-sm font-semibold tabular-nums',
        warn && 'warn text-warn-text'
      )}
    >
      {value}
    </b>
  </div>
);

const SCHEDULER_TABS = [
  ['scheduler', 'details'],
  ['timers', 'timers'],
  ['runs', 'runs']
] as const;

const SchedulerRow = ({ m, a }: { m: Model; a: HealthActions }) => {
  const last = m.runs?.last
    ? `last run ${hhmm(runTime(m.runs.last.when))}`
    : 'no run yet';
  const value = m.live ? 'on events' : m.nextRun ? `~${hhmm(m.nextRun)}` : '–';
  const c = m.controls;
  return (
    <div className={ROW}>
      <div className={MAIN}>
        <b>Scheduler</b>
        <span className={LINE}>{last}</span>
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {c ? (
            <CmdButton
              cmd="run"
              label="Run now"
              view={c.states.run}
              onClick={a.run}
              className={CONTROL_BUTTON}
            />
          ) : null}
          {SCHEDULER_TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={CONTROL_BUTTON}
              data-w={id}
              onClick={() => a.tab(id)}
            >
              {label}
            </button>
          ))}
        </span>
        {c ? <ControlStatus view={c.states.run} /> : null}
      </div>
      <b className="pf-val flex-none font-mono text-sm font-semibold tabular-nums">
        {value}
      </b>
    </div>
  );
};

/** The Slack row: what the host reports, and with a control token the level and mute to send */
const NotifyRow = ({
  m,
  a,
  now
}: {
  m: Model;
  a: HealthActions;
  now: Date;
}) => {
  const c = m.controls;
  const dial = c?.notify.current ?? m.runs?.notify;
  const muted = muteEndText(dial, now);
  const silent = c !== null && dial === undefined;
  const value = !dial
    ? '–'
    : muted
      ? `${dial.level} · muted until ${muted}`
      : dial.level;
  return (
    <ControlRow
      title="Slack notices"
      line={
        silent
          ? 'the host reports no dial yet'
          : 'what the host forwards to Slack; the rest stays on Activity › Notices'
      }
      value={value}
      warn={Boolean(muted)}
      actions={
        c ? (
          <>
            <ChoiceGroup
              label="Level"
              choices={NOTIFY_CHOICES.map(({ level, label }) => ({
                key: level,
                label,
                pressed: c.notify.level === level
              }))}
              disabled={busy(c.states.notify) || silent}
              onPick={(level) => a.notifyLevel(level)}
            />
            <ChoiceGroup
              label="Mute"
              choices={MUTE_CHOICES.map(({ mute, label }) => ({
                key: mute,
                label,
                pressed: c.notify.mute === mute
              }))}
              disabled={busy(c.states.notify) || silent}
              onPick={(mute) => a.notifyMute(mute)}
            />
            <button
              type="button"
              className={cn('ctl-apply', CONTROL_BUTTON)}
              data-apply="notify"
              disabled={
                busy(c.states.notify) ||
                silent ||
                c.notify.level === null ||
                !c.notify.changed
              }
              onClick={a.notify}
            >
              Apply
            </button>
            <ControlStatus view={c.states.notify} />
          </>
        ) : null
      }
    />
  );
};

/** The PRs-in-flight limit and the daily effort cap, with their steppers when the desk can send; the Guard page shows them too */
export const BudgetRows = ({
  m,
  a
}: {
  m: Model;
  a: Pick<HealthActions, 'step' | 'apply'>;
}) => {
  const loaded = m.runs !== null;
  const { used, max } = m.limits.prs;
  const e = m.limits.effort;
  const c = m.controls;
  return (
    <>
      <ControlRow
        title="Agent PRs in flight"
        line={`${used} open now${c ? '' : ' · set per session with /work-queue limit=N'}`}
        value={loaded ? String(max) : '–'}
        actions={
          c ? (
            <Stepper
              control="limit"
              range={LIMIT_RANGE}
              current={c.limit.current}
              draft={c.limit.draft}
              view={c.states.limit}
              fmt={String}
              onStep={(delta) => a.step('limit', delta)}
              onApply={() => a.apply('limit')}
            />
          ) : null
        }
      />
      <ControlRow
        title="Daily effort cap"
        line={`${e ? percent(e.share) : '–'} used today${c ? '' : ' · AGENT_QUEUE_IMPLEMENT_CAP_USD on the host'}`}
        value={e ? usd(e.cap) : '–'}
        actions={
          c ? (
            <Stepper
              control="cap"
              range={CAP_RANGE}
              current={c.cap.current}
              draft={c.cap.draft}
              view={c.states.cap}
              fmt={usd}
              onStep={(delta) => a.step('cap', delta)}
              onApply={() => a.apply('cap')}
            />
          ) : null
        }
      />
    </>
  );
};

export const AgentControls = ({
  m,
  a,
  now
}: {
  m: Model;
  a: HealthActions;
  now: Date;
}) => {
  const loaded = m.runs !== null;
  const queue = !loaded ? '–' : m.limits.paused ? 'Paused' : 'Running';
  const c = m.controls;
  return (
    <Section label="CONTROLS" src={c ? '' : 'read-only'}>
      <div className="flex flex-col">
        <ControlRow
          title="Queue"
          line={
            c
              ? 'pause stops the scheduler launching work'
              : 'cdwr agent pause · cdwr agent resume'
          }
          value={queue}
          warn={m.limits.paused}
          actions={
            c ? (
              <>
                <CmdButton
                  cmd={c.paused ? 'resume' : 'pause'}
                  label={c.paused ? 'Resume' : 'Pause'}
                  view={c.states.pause}
                  onClick={() => a.pause(c.paused ? 'resume' : 'pause')}
                  className={CONTROL_BUTTON}
                />
                <ControlStatus view={c.states.pause} />
              </>
            ) : null
          }
        />
        <BudgetRows m={m} a={a} />
        <NotifyRow m={m} a={a} now={now} />
        <SchedulerRow m={m} a={a} />
      </div>
      <p className="text-muted-foreground text-xs">
        {c
          ? `Commands go to ${c.host}, which applies them at its next tick.`
          : 'Read-only here: add a control token in Settings to steer from the desk. The CLI steers the queue meanwhile.'}
      </p>
    </Section>
  );
};

// ---------- Hosts & heartbeat ----------

const STEPS: readonly HandBackState[] = [
  'attended',
  'handing back',
  'handed back',
  'idle'
];

const STEP_RULE: Record<HandBackState, { label: string; sub: string }> = {
  attended: {
    label: 'attended',
    sub: `heartbeat within ${SESSION_ATTENDED_MIN} min`
  },
  'handing back': {
    label: 'handing back',
    sub: `no heartbeat for ${SESSION_ATTENDED_MIN}–${SESSION_HANDBACK_MIN} min`
  },
  'handed back': {
    label: 'handed back',
    sub: 'the NUC has the queue and sampled within its silent limit'
  },
  idle: { label: 'idle', sub: 'the NUC is silent too; queue may schedule' }
};

export const MacPanel = ({ m }: { m: Model }) => {
  const h = m.handBack;
  if (!h.host) return null;
  const attended = h.state === 'attended';
  const ticket = attended ? m.session?.ticket : undefined;
  const text =
    attended && ticket
      ? `you are on ${ticket} · the queue schedules nothing here`
      : h.ageMin === null
        ? ''
        : `seen ${shortAge(h.ageMin)} ago`;
  return (
    <div className={cn('pf-box mac border-info/25 bg-info/12', BOX)}>
      <HostHead kind="mac" name={h.host}>
        {attended ? (
          <Chip text="ATTENDED" tone="info" />
        ) : (
          <Chip text={h.state.toUpperCase()} tone="muted" />
        )}
      </HostHead>
      {text ? <Sub>{text}</Sub> : null}
      <div
        className="pf-strip mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4"
        role="img"
        aria-label={`Hand-back to the NUC: ${h.state}, one of ${STEPS.join(', ')}`}
      >
        {STEPS.map((s) => (
          <span
            key={s}
            className={cn(
              'flex min-w-0 flex-col gap-1',
              s === h.state ? 'on text-info-text' : 'text-muted-foreground'
            )}
          >
            <i
              className={cn(
                'block h-1 rounded-full',
                s === h.state ? 'bg-info' : 'bg-border'
              )}
            ></i>
            <b className="text-xs">{STEP_RULE[s].label}</b>
            <small className="text-muted-foreground text-xs">
              {STEP_RULE[s].sub}
            </small>
          </span>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">
        Computed from sessions alone: the Mac's newest attended heartbeat within{' '}
        {SESSION_ATTENDED_MIN} min is attended, within {SESSION_HANDBACK_MIN}{' '}
        min it is handing back; after that the NUC's heartbeat decides between
        handed back and idle. An ended session drops at once.
      </p>
    </div>
  );
};

const VERDICT: Record<string, { text: string; tone: StatusTone }> = {
  idle: { text: 'IDLE', tone: 'ok' },
  busy: { text: 'BUSY', tone: 'ok' },
  stale: { text: 'STALE', tone: 'muted' },
  bad: { text: 'BAD', tone: 'bad' }
};

export const NucRow = ({ m }: { m: Model }) => {
  const n = m.nuc;
  const host = m.host;
  const box = cn('border-border bg-background', BOX);
  if (!n || !host)
    return (
      <div className={box}>
        <HostHead kind="stale" name="nuc" />
        <Sub>no samples yet</Sub>
      </div>
    );
  const v =
    VERDICT[n.verdict === 'ok' ? (n.busy ? 'busy' : 'idle') : n.verdict];
  return (
    <div className={box}>
      <HostHead kind={n.verdict} name={n.host}>
        <Chip text={v.text} tone={v.tone} />
      </HostHead>
      <Sub>
        {`heartbeat ${shortAge(n.ageMin)} ago · every ${Math.round(host.intervalMin)} min · CPU ${percent(n.cpu)}`}
      </Sub>
    </div>
  );
};

export const MacToday = ({ m }: { m: Model }) => {
  if (!m.handBack.host && !m.macToday.length) return null;
  const attended = m.handBack.state === 'attended';
  const time = 'pf-t text-foreground font-mono font-medium';
  return (
    <div>
      <h3 className={cn('mb-1.5', LABEL)}>mac today</h3>
      {m.macToday.length || attended ? (
        <div className="text-muted-foreground grid grid-cols-5 gap-x-3 gap-y-1 text-xs">
          {m.macToday.map((e, i) => [
            <span key={`t${i}`} className={time}>
              {hhmm(e.lastSeen)}
            </span>,
            <span key={`k${i}`} className="col-span-4">
              {e.kind} session · last seen
            </span>
          ])}
          {attended ? (
            <>
              <span className={time}>now</span>
              <span className="col-span-4">attended</span>
            </>
          ) : null}
        </div>
      ) : (
        <Sub>no sessions today</Sub>
      )}
    </div>
  );
};

// ---------- Versions ----------

const VersionRow = ({
  title,
  v,
  behindText,
  extra = ''
}: {
  title: string;
  v: VersionState;
  behindText: string;
  extra?: string;
}) => {
  const [text, tone, mono]: [string, StatusTone, string] =
    v.state === 'behind'
      ? [behindText, 'warn', `${v.runs} → ${v.main}`]
      : v.state === 'current'
        ? ['up to date', 'ok', v.runs ?? '–']
        : ['unknown', 'muted', v.runs ?? '–'];
  return (
    <div className={ROW}>
      <div className={MAIN}>
        <b>{title}</b>
        {extra ? <span className={LINE}>{extra}</span> : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-1">
        <Chip text={text} tone={tone} />
        <code className={MONO_TEXT}>{mono}</code>
      </div>
    </div>
  );
};

const InstallRow = ({ m }: { m: Model }) => {
  const install = m.versions.install;
  const items = m.runs?.job?.items ?? '';
  const [chipText, tone, line]: [string, StatusTone, string] =
    install === 'current'
      ? ['current', 'ok', 'matches main']
      : install === 'stale'
        ? ['stale', 'warn', `out of date${items ? ` (${items})` : ''}`]
        : ['unknown', 'muted', 'unknown'];
  return (
    <div className={ROW}>
      <div className={MAIN}>
        <b>Scheduler scripts</b>
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-1">
        <Chip text={chipText} tone={tone} />
        <span className={MONO_TEXT}>{line}</span>
      </div>
    </div>
  );
};

export const Versions = ({ m }: { m: Model }) => (
  <Section label="VERSIONS & UPDATES">
    <div className="flex flex-col">
      <VersionRow
        title="nuc image"
        v={m.versions.image}
        behindText="update available"
      />
      <VersionRow
        title="This desk"
        v={m.versions.desk}
        behindText="out of date"
        extra={
          m.versions.desk.state === 'behind'
            ? m.web
              ? 'cdwr agent deploy, then reload'
              : 'cdwr agent desk install'
            : ''
        }
      />
      <InstallRow m={m} />
    </div>
  </Section>
);

// ---------- Health ----------

/** A failing row links to the problem card that explains it */
const Why = ({
  m,
  c,
  onProblem
}: {
  m: Model;
  c: HealthCheck;
  onProblem: (id: string) => void;
}) => {
  const problem = problemOf(m.problems, c.name);
  const text = problem?.text || c.note || 'failing';
  if (!problem) return <small className="text-bad-text text-xs">{text}</small>;
  const id = problemId(problem);
  return (
    <small className="text-bad-text text-xs">
      <button
        type="button"
        className="pf-problem focus-visible:outline-bad cursor-pointer underline focus-visible:outline-2 focus-visible:outline-offset-2"
        data-problem={id}
        onClick={() => onProblem(id)}
      >
        {text}
      </button>
    </small>
  );
};

export const HealthChecks = ({
  m,
  now,
  onProblem
}: {
  m: Model;
  now: Date;
  onProblem: (id: string) => void;
}) => (
  <Section label="HEALTH CHECKS">
    {m.health.length ? (
      <ul className="flex flex-col gap-2.5 text-sm">
        {m.health.map((c) => (
          <li key={c.name} className="flex items-start gap-3">
            <HostDot kind={c.ok ? '' : 'bad'} className="mt-1.5" />
            <span className="pf-hname flex min-w-0 flex-1 flex-col">
              <span>{c.name}</span>
              {c.ok ? (
                c.note ? (
                  <small className="pf-note text-muted-foreground text-xs">
                    {c.note}
                  </small>
                ) : null
              ) : (
                <Why m={m} c={c} onProblem={onProblem} />
              )}
            </span>
            <code className={cn(MONO_TEXT, 'text-right whitespace-nowrap')}>
              {c.at === null ? 'never' : ageText((now.getTime() - c.at) / 6e4)}
            </code>
          </li>
        ))}
      </ul>
    ) : (
      <Sub>no checks yet</Sub>
    )}
  </Section>
);

const STAT = 'pf-stat font-mono text-xs font-medium';

/** How many checks pass or fail, and how many updates wait */
export const HealthStats = ({ m }: { m: Model }) => {
  const p = health(m);
  const ok = m.health.filter((c) => c.ok).length;
  return (
    <div className="pf-stats flex flex-wrap gap-2">
      {!m.runs ? (
        <span className={cn(STAT, 'text-muted-foreground')}>checks –</span>
      ) : p.failing.length ? (
        <span className={cn(STAT, 'bad text-bad-text')}>
          {p.failing.length} failing
        </span>
      ) : (
        <span className={cn(STAT, 'ok text-ok-text')}>
          {ok} of {m.health.length} checks ok
        </span>
      )}
      {p.updates ? (
        <span className={cn(STAT, 'warn text-warn-text')}>
          {plural(p.updates, 'update', 'updates')}
        </span>
      ) : null}
    </div>
  );
};
