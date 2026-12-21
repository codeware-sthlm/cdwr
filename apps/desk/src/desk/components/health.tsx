import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import type { ComponentProps, ReactNode } from 'react';

import { SESSION_ATTENDED_MIN, SESSION_HANDBACK_MIN } from '../constants';
import { NONE, ageText, hhmm, plural, runTime, usd } from '../format';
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
  CHAT_CAP_DEFAULT,
  CHAT_CAP_RANGE,
  LIMIT_RANGE,
  MUTE_CHOICES,
  type MuteChoice,
  NOTIFY_CHOICES,
  type StepControl,
  busy,
  muteEndText
} from '../view/controls';
import { health } from '../view/header';
import type { StatusTone } from '../view/queue';

import { percent } from './capacity';
import { ChoiceGroup, CmdButton, ControlStatus, Stepper } from './controls';
import {
  SectionLabel,
  SettingLine,
  SettingRow,
  SettingTitle,
  SettingsCard
} from './setting-row';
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
  step: (control: StepControl, delta: number) => void;
  apply: (control: StepControl) => void;
  notifyLevel: (level: NotifyLevel) => void;
  notifyMute: (mute: MuteChoice) => void;
  notify: () => void;
};

/** A quiet mono value: a code or a span */
const MonoText = ({
  as: Tag = 'code',
  className,
  ...props
}: ComponentProps<'code'> & { as?: 'code' | 'span' }) => (
  <Tag
    className={cn(
      'bg-transparent p-0 font-mono text-xs wrap-anywhere text-muted-foreground',
      className
    )}
    {...props}
  />
);

/** A host's bordered box */
const Box = ({ className, ...props }: ComponentProps<'div'>) => (
  <div
    className={cn('flex flex-col gap-2 rounded-lg border px-4 py-3', className)}
    {...props}
  />
);

/** A health stat: a mono figure, its tone class on top */
const Stat = ({ className, ...props }: ComponentProps<'span'>) => (
  <span
    className={cn('pf-stat font-mono text-xs font-medium', className)}
    {...props}
  />
);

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
  <p className="text-xs text-muted-foreground">{children}</p>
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
  <SettingRow
    aside={
      <b
        className={cn(
          'pf-val flex-none font-mono text-sm font-semibold tabular-nums',
          warn && 'warn text-warn-text'
        )}
      >
        {value}
      </b>
    }
  >
    <SettingTitle>{title}</SettingTitle>
    <SettingLine>{line}</SettingLine>
    {actions ? (
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {actions}
      </div>
    ) : null}
  </SettingRow>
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
  const value = m.live ? 'on events' : m.nextRun ? `~${hhmm(m.nextRun)}` : NONE;
  const c = m.controls;
  return (
    <SettingRow
      aside={
        <b className="pf-val flex-none font-mono text-sm font-semibold tabular-nums">
          {value}
        </b>
      }
    >
      <SettingTitle>Scheduler</SettingTitle>
      <SettingLine>{last}</SettingLine>
      <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {c ? (
          <CmdButton
            cmd="run"
            label="Run now"
            view={c.states.run}
            onClick={a.run}
          />
        ) : null}
        {SCHEDULER_TABS.map(([id, label]) => (
          <Button
            key={id}
            variant="outline"
            size="sm"
            data-w={id}
            onClick={() => a.tab(id)}
          >
            {label}
          </Button>
        ))}
      </span>
      {c ? <ControlStatus view={c.states.run} /> : null}
    </SettingRow>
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
    ? NONE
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
            <Button
              variant="outline"
              size="sm"
              className="ctl-apply"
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
            </Button>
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
        value={loaded ? String(max) : NONE}
        actions={
          c ? (
            <Stepper
              control="limit"
              label="Agent PRs in flight"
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
        line={`${e ? percent(e.share) : NONE} used today${c ? '' : ' · AGENT_QUEUE_IMPLEMENT_CAP_USD on the host'}`}
        value={e ? usd(e.cap) : NONE}
        actions={
          c ? (
            <Stepper
              control="cap"
              label="Daily effort cap"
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
      {c ? (
        <ControlRow
          title="Monthly chat cap"
          line={
            c.chatCap.source === 'host'
              ? 'Stops the desk chat for the month · as the host reports'
              : c.chatCap.source === 'desk'
                ? 'Stops the desk chat for the month · as last set from the desk'
                : `Stops the desk chat for the month · ${usd(CHAT_CAP_DEFAULT)} unless set here; the host reports no value`
          }
          value={c.chatCap.current === null ? NONE : usd(c.chatCap.current)}
          actions={
            <Stepper
              control="chatCap"
              label="Monthly chat cap"
              range={CHAT_CAP_RANGE}
              current={c.chatCap.current}
              draft={c.chatCap.draft}
              view={c.states.chatCap}
              fmt={usd}
              onStep={(delta) => a.step('chatCap', delta)}
              onApply={() => a.apply('chatCap')}
            />
          }
        />
      ) : null}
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
  const queue = !loaded ? NONE : m.limits.paused ? 'Paused' : 'Running';
  const c = m.controls;
  return (
    <SettingsCard title="CONTROLS" src={c ? '' : 'read-only'}>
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
      <p className="text-xs text-muted-foreground">
        {c
          ? `Commands go to ${c.host}, which applies them at its next tick.`
          : 'Read-only here: add a control token in Settings to steer from the desk. The CLI steers the queue meanwhile.'}
      </p>
    </SettingsCard>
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
    <Box className="pf-box mac border-info/25 bg-info/12">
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
            <small className="text-xs text-muted-foreground">
              {STEP_RULE[s].sub}
            </small>
          </span>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Computed from sessions alone: the Mac's newest attended heartbeat within{' '}
        {SESSION_ATTENDED_MIN} min is attended, within {SESSION_HANDBACK_MIN}{' '}
        min it is handing back; after that the NUC's heartbeat decides between
        handed back and idle. An ended session drops at once.
      </p>
    </Box>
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
  const box = 'border-border bg-background';
  if (!n || !host)
    return (
      <Box className={box}>
        <HostHead kind="stale" name="nuc" />
        <Sub>no samples yet</Sub>
      </Box>
    );
  const v =
    VERDICT[n.verdict === 'ok' ? (n.busy ? 'busy' : 'idle') : n.verdict];
  return (
    <Box className={box}>
      <HostHead kind={n.verdict} name={n.host}>
        <Chip text={v.text} tone={v.tone} />
      </HostHead>
      <Sub>
        {`heartbeat ${shortAge(n.ageMin)} ago · every ${Math.round(host.intervalMin)} min · CPU ${percent(n.cpu)}`}
      </Sub>
      {n.reboot ? <p className="text-xs text-warn-text">{n.reboot}</p> : null}
    </Box>
  );
};

export const MacToday = ({ m }: { m: Model }) => {
  if (!m.handBack.host && !m.macToday.length) return null;
  const attended = m.handBack.state === 'attended';
  const time = 'pf-t text-foreground font-mono font-medium';
  return (
    <div>
      <SectionLabel as="h3" className="mb-1.5">
        mac today
      </SectionLabel>
      {m.macToday.length || attended ? (
        <div className="grid grid-cols-5 gap-x-3 gap-y-1 text-xs text-muted-foreground">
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
        ? ['up to date', 'ok', v.runs ?? NONE]
        : ['unknown', 'muted', v.runs ?? NONE];
  return (
    <SettingRow
      aside={
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-1">
          <Chip text={text} tone={tone} />
          <MonoText>{mono}</MonoText>
        </div>
      }
    >
      <SettingTitle>{title}</SettingTitle>
      {extra ? <SettingLine>{extra}</SettingLine> : null}
    </SettingRow>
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
    <SettingRow
      aside={
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-1">
          <Chip text={chipText} tone={tone} />
          <MonoText as="span">{line}</MonoText>
        </div>
      }
    >
      <SettingTitle>Scheduler scripts</SettingTitle>
    </SettingRow>
  );
};

export const Versions = ({ m }: { m: Model }) => (
  <SettingsCard title="VERSIONS & UPDATES">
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
  </SettingsCard>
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
  if (!problem) return <small className="text-xs text-bad-text">{text}</small>;
  const id = problemId(problem);
  return (
    <small className="text-xs text-bad-text">
      <button
        type="button"
        className="pf-problem cursor-pointer underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bad"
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
  <SettingsCard title="HEALTH CHECKS">
    {m.health.length ? (
      <ul className="flex flex-col gap-2.5 text-sm">
        {m.health.map((c) => (
          <li key={c.name} className="flex items-start gap-3">
            <HostDot kind={c.ok ? '' : 'bad'} className="mt-1.5" />
            <span className="pf-hname flex min-w-0 flex-1 flex-col">
              <span>{c.name}</span>
              {c.ok ? (
                c.note ? (
                  <small className="pf-note text-xs text-muted-foreground">
                    {c.note}
                  </small>
                ) : null
              ) : (
                <Why m={m} c={c} onProblem={onProblem} />
              )}
            </span>
            <MonoText className="text-right whitespace-nowrap">
              {c.at === null ? 'never' : ageText((now.getTime() - c.at) / 6e4)}
            </MonoText>
          </li>
        ))}
      </ul>
    ) : (
      <Sub>no checks yet</Sub>
    )}
  </SettingsCard>
);

/** How many checks pass or fail, and how many updates wait */
export const HealthStats = ({ m }: { m: Model }) => {
  const p = health(m);
  const ok = m.health.filter((c) => c.ok).length;
  return (
    <div className="pf-stats flex flex-wrap gap-2">
      {!m.runs ? (
        <Stat className="text-muted-foreground">checks {NONE}</Stat>
      ) : p.failing.length ? (
        <Stat className="bad text-bad-text">{p.failing.length} failing</Stat>
      ) : (
        <Stat className="ok text-ok-text">
          {ok} of {m.health.length} checks ok
        </Stat>
      )}
      {p.updates ? (
        <Stat className="warn text-warn-text">
          {plural(p.updates, 'update', 'updates')}
        </Stat>
      ) : null}
    </div>
  );
};
