// A throwaway: the phone desk's boards for COD-1255, drawn from invented data with the desk's own
// styles and parts. `?screen=` picks the board; nothing here is wired to Linear, GitHub or Fly
import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { Textarea } from '@codeware/shared/ui/shadcn/components/textarea';
import { cn } from '@codeware/shared/util/ui';
import {
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  CloudCog,
  ExternalLink,
  FilePen,
  FilePlus,
  History,
  House,
  Inbox,
  Laptop,
  Layers,
  LockOpen,
  MessageCircle,
  RotateCcw,
  Server,
  ShieldAlert,
  Trash2,
  Undo2
} from 'lucide-react';
import { type ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import {
  Confirmation,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRequest,
  ConfirmationTitle
} from '../../desk/src/desk/components/ai-elements/confirmation';
import {
  Message,
  MessageContent
} from '../../desk/src/desk/components/ai-elements/message';
import {
  StatusBadge,
  toneDot
} from '../../desk/src/desk/components/status-badge';
import type { StatusTone } from '../../desk/src/desk/view/queue';

import '../../desk/src/fonts.css';
import './harness.css';

type Screen =
  | 'home'
  | 'waiting'
  | 'deck'
  | 'pile'
  | 'platform'
  | 'tenant'
  | 'confirm'
  | 'gate'
  | 'ask'
  | 'ask-confirm';

// ---- The parts every board shares -------------------------------------------------------------

const TABS = [
  { id: 'home', label: 'Home', icon: House },
  { id: 'waiting', label: 'Waiting', icon: Inbox, count: 9 }, // MUST.length
  { id: 'deck', label: 'Decks', icon: Layers, count: 23 },
  { id: 'platform', label: 'Platform', icon: Server },
  { id: 'ask', label: 'Ask', icon: MessageCircle }
] as const;

const tabOf = (screen: Screen): string =>
  screen === 'pile'
    ? 'deck'
    : screen === 'tenant' || screen === 'confirm' || screen === 'gate'
      ? 'platform'
      : screen === 'ask-confirm'
        ? 'ask'
        : screen;

/** The phone page: a title bar, the board, and the tab bar fixed at the foot */
const Shell = ({
  screen,
  title,
  back,
  aside,
  children
}: {
  screen: Screen;
  title: string;
  back?: boolean;
  aside?: ReactNode;
  children: ReactNode;
}) => (
  <div className="min-h-dvh bg-background pb-20 text-foreground">
    <header className="sticky top-0 z-10 flex h-12 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur">
      {back ? (
        <Button variant="ghost" size="icon" aria-label="Back">
          <ArrowLeft />
        </Button>
      ) : null}
      <h1 className="text-base font-semibold">{title}</h1>
      <span className="ml-auto flex items-center gap-2">{aside}</span>
    </header>
    <main className="grid gap-4 p-4">{children}</main>
    <nav
      aria-label="Sections"
      className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-t bg-background pb-[env(safe-area-inset-bottom)]"
    >
      {TABS.map((t) => {
        const on = tabOf(screen) === t.id;
        return (
          <span
            key={t.id}
            className={cn(
              'relative flex h-16 flex-col items-center justify-center gap-1 text-[11px]',
              on ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            <t.icon className="size-5" aria-hidden="true" />
            {t.label}
            {'count' in t ? (
              <span className="absolute top-2 left-1/2 ml-2 rounded-full bg-primary px-1.5 font-mono text-[10px] leading-4 text-primary-foreground">
                {t.count}
              </span>
            ) : null}
          </span>
        );
      })}
    </nav>
  </div>
);

const Section = ({
  title,
  count,
  more,
  children
}: {
  title: string;
  count?: number;
  more?: string;
  children: ReactNode;
}) => (
  <section className="grid gap-2">
    <div className="flex items-baseline gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      {count === undefined ? null : (
        <span className="font-mono text-xs text-muted-foreground">{count}</span>
      )}
      {more ? (
        <span className="ml-auto flex items-center text-xs text-muted-foreground">
          {more}
          <ChevronRight className="size-3.5" aria-hidden="true" />
        </span>
      ) : null}
    </div>
    {children}
  </section>
);

const AskButton = () => (
  <Button variant="outline" size="sm">
    <MessageCircle data-icon="inline-start" />
    Ask
  </Button>
);

/** The raw desk command, folded away: the button sends it, the details only show it */
const CommandDetails = ({ text }: { text: string }) => (
  <details className="text-xs text-muted-foreground">
    <summary className="cursor-pointer">Command details</summary>
    <code className="mt-1 block rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-[11px] break-all">
      {text}
    </code>
  </details>
);

type Item = {
  kind: string;
  tone: StatusTone;
  id: string;
  /** What it is */
  title: string;
  /** Why it waits */
  why: string;
  age: string;
  /** The next action, as the main button */
  action: string;
  /** The one-line fix, for a stuck item */
  fix?: string;
  /** The desk command the action button sends, shown only under details */
  command?: string;
  /** Approve opens the GitHub app */
  external?: boolean;
  /** No desk command can do it: the step runs from the Mac */
  mac?: boolean;
  /** Resolves itself: shown only in the quiet "Agent will handle" line, never counted */
  agent?: boolean;
  urgency?: string;
};

/** The one shape of every waiting item: what, why, how long, the next action, and Ask */
const ItemCard = ({ item, compact }: { item: Item; compact?: boolean }) => (
  <Card className="gap-2 px-4 py-3" data-item>
    <div className="flex items-center gap-2">
      <StatusBadge tone={item.tone}>{item.kind}</StatusBadge>
      <span className="font-mono text-xs font-semibold">{item.id}</span>
      <span className="ml-auto font-mono text-xs text-muted-foreground">
        {item.age}
      </span>
    </div>
    <h3 className="text-sm leading-snug font-semibold">{item.title}</h3>
    <p className="text-xs text-muted-foreground">{item.why}</p>
    {!compact && item.fix ? (
      <p className="text-xs">
        <span className="text-muted-foreground">Fix: </span>
        {item.fix}
      </p>
    ) : null}
    {!compact && item.command ? <CommandDetails text={item.command} /> : null}
    <div className="flex items-center gap-2 pt-1">
      {item.mac ? (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Laptop className="size-3.5" aria-hidden="true" />
          Needs your Mac
        </span>
      ) : (
        <Button size="sm">
          {item.action}
          {item.external ? <ExternalLink data-icon="inline-end" /> : null}
        </Button>
      )}
      <span className="ml-auto" />
      <AskButton />
    </div>
  </Card>
);

// ---- Invented data ---------------------------------------------------------------------------

const WAITING: Item[] = [
  {
    urgency: 'Blocks production',
    kind: 'Deploy failed',
    tone: 'bad',
    id: 'COD-1301',
    title: 'cdwr-cms-codeware did not answer its health check after the deploy',
    why: 'Production runs the previous release. The deploy of 4f2a1c9 failed twice, 60 s apart',
    age: '12m',
    action: 'Open tenant'
  },
  {
    urgency: 'Blocks other tickets',
    kind: 'Approve now',
    tone: 'ok',
    id: 'PR #1045',
    title: 'COD-1302: the scheduler reads the review decision per head',
    why: 'Your review · touches tools/cdwr/agent-queue/**. Checks green, nothing pending: an approval merges it. COD-1309 waits on it',
    age: '25m',
    action: 'Approve in GitHub',
    external: true
  },
  {
    urgency: 'Blocks other tickets',
    kind: 'Needs approval',
    tone: 'warn',
    id: 'PR #1042',
    title: 'COD-1303: agent-host image pins Node 22.12',
    why: 'Your review · touches apps/agent-host/**. CI still running, 2 of 5 checks done. COD-1304 waits on it',
    age: '2h',
    action: 'Approve in GitHub',
    external: true
  },
  {
    urgency: 'Blocks other tickets',
    kind: 'Approval dismissed',
    tone: 'warn',
    id: 'PR #1038',
    title: 'COD-1305: fly-deployment.yml waits for the image job',
    why: 'Any approver · your approval was dismissed by a push of 2 commits after it',
    age: '5h',
    action: 'Approve again',
    external: true
  },
  {
    urgency: 'Blocks other tickets',
    kind: 'Hand-off',
    tone: 'warn',
    id: 'COD-1320',
    title: 'Fonts upload before PR #1040 merges',
    why: 'Before the merge, you: upload the licensed fonts to the media bucket. No desk command covers it',
    age: '4h',
    action: '',
    mac: true
  },
  {
    urgency: 'Plan questions',
    kind: 'Plan ready',
    tone: 'info',
    id: 'COD-1307',
    title: 'Which token reruns a workflow?',
    why: 'The plan asks you first: Actions write on the app, or your token. The whole ticket waits on it',
    age: '1d',
    action: 'Answer'
  },
  {
    urgency: 'Stuck',
    kind: 'Merge queue miss',
    tone: 'bad',
    id: 'COD-1306',
    title: 'Queue drops the merge after the 60-minute check timeout',
    why: 'The merge queue gave up on PR #1036: the extended job ran past 60 minutes',
    fix: 'Rerun the extended job; the watch enqueues it again once green',
    command: 'rerun {"ticket":"COD-1306","pr":1036,"workflow":"ci.yml"}',
    age: '1h',
    action: 'Rerun'
  },
  {
    urgency: 'Stuck',
    kind: 'Needs rerun',
    tone: 'warn',
    id: 'COD-1308',
    title: 'Push notices for needs-you-now only',
    why: 'CI failed on statusline-sh.spec, a known flake; the branch does not touch it',
    fix: 'Rerun the failed job',
    command: 'rerun {"ticket":"COD-1308","pr":1033,"workflow":"ci.yml"}',
    age: '3h',
    action: 'Rerun'
  },
  {
    urgency: 'Stuck',
    kind: 'Check outdated',
    tone: 'warn',
    id: 'COD-1309',
    title: 'Docs search ranks headings first',
    why: 'The pre-merge check ran on the head before the last push, so it no longer counts',
    fix: 'Rerun the check on the new head',
    command: 'rerun {"ticket":"COD-1309","pr":1031,"workflow":"ci.yml"}',
    age: '6h',
    action: 'Rerun'
  },
  {
    agent: true,
    kind: 'Behind main',
    tone: 'muted',
    id: 'COD-1310',
    title: 'Tenant sheet shows the gate state',
    why: 'Conflicts with main in desk/state.ts; the next implement run rebases it',
    age: '9h',
    action: ''
  },
  {
    agent: true,
    kind: 'Holder ended',
    tone: 'muted',
    id: 'COD-1311',
    title: 'Worktree add tolerates a read-only history file',
    why: 'The session ended mid-wait; the scheduler takes it over on its next tick',
    age: '40m',
    action: ''
  }
];

/** Only what Håkan must act on counts, in the list and the badge */
const MUST = WAITING.filter((i) => !i.agent);
const AGENT = WAITING.filter((i) => i.agent);

/** The quiet line for what resolves itself */
const AgentLine = () => (
  <details className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
    <summary className="flex cursor-pointer items-center gap-1.5">
      <CloudCog className="size-3.5" aria-hidden="true" />
      Agent will handle {AGENT.length}: {AGENT.map((i) => i.kind).join(', ')}
    </summary>
    <ul className="mt-2 grid gap-1">
      {AGENT.map((i) => (
        <li key={i.id}>
          <span className="font-mono">{i.id}</span> {i.why}
        </li>
      ))}
    </ul>
  </details>
);

/** One line of a list on Home: badge, id, title cut to fit, age */
const Row = ({
  badge,
  tone,
  id,
  title,
  end
}: {
  badge: string;
  tone: StatusTone;
  id: string;
  title: string;
  end: string;
}) => (
  <div className="flex h-10 items-center gap-2 border-t px-3 text-sm first:border-t-0">
    <span className={toneDot({ tone })} aria-hidden="true" />
    <span className="w-16 flex-none font-mono text-xs">{id}</span>
    <span className="min-w-0 flex-1 truncate">
      <span className="text-muted-foreground">{badge} · </span>
      {title}
    </span>
    <span className="flex-none font-mono text-xs text-muted-foreground">
      {end}
    </span>
  </div>
);

type Tenant = {
  name: string;
  app: string;
  deploy: string;
  deployTone: StatusTone;
  health: string;
  healthTone: StatusTone;
  sentry: number;
};

const TENANTS: Tenant[] = [
  {
    name: 'codeware',
    app: 'cms',
    deploy: 'Failed 4f2a1c9',
    deployTone: 'bad',
    health: '500 · 1.2 s',
    healthTone: 'bad',
    sentry: 3
  },
  {
    name: 'codeware',
    app: 'headless',
    deploy: 'Live 4f2a1c9 · 12m',
    deployTone: 'ok',
    health: '200 · 140 ms',
    healthTone: 'ok',
    sentry: 0
  },
  {
    name: 'cdwr-io',
    app: 'cms',
    deploy: 'Live 4f2a1c9 · 14m',
    deployTone: 'ok',
    health: '200 · 180 ms',
    healthTone: 'ok',
    sentry: 1
  },
  {
    name: 'moon',
    app: 'cms',
    deploy: 'Deploying 4f2a1c9',
    deployTone: 'info',
    health: '200 · 210 ms',
    healthTone: 'ok',
    sentry: 0
  },
  {
    name: 'moon',
    app: 'headless',
    deploy: 'Live 9b1e07d · 2d',
    deployTone: 'ok',
    health: '200 · 160 ms',
    healthTone: 'ok',
    sentry: 0
  },
  {
    name: 'host',
    app: 'cms',
    deploy: 'Live 4f2a1c9 · 15m',
    deployTone: 'ok',
    health: '200 · 120 ms',
    healthTone: 'ok',
    sentry: 0
  }
];

const TenantRow = ({ t }: { t: Tenant }) => (
  <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5 border-t px-4 py-2.5 first:border-t-0">
    <span className="flex min-w-0 items-center gap-2 text-sm">
      <span className={toneDot({ tone: t.healthTone })} aria-hidden="true" />
      <span className="truncate font-medium">{t.name}</span>
      <span className="text-xs text-muted-foreground">{t.app}</span>
    </span>
    <span
      className={cn(
        'font-mono text-xs',
        t.sentry > 0 ? 'text-warn-text' : 'text-muted-foreground'
      )}
    >
      {t.sentry} Sentry
    </span>
    <span className="flex gap-3 pl-4 text-xs">
      <span
        className={cn(
          t.deployTone === 'bad'
            ? 'text-bad-text'
            : t.deployTone === 'info'
              ? 'text-info-text'
              : 'text-muted-foreground'
        )}
      >
        {t.deploy}
      </span>
      <span
        className={cn(
          'font-mono',
          t.healthTone === 'bad' ? 'text-bad-text' : 'text-muted-foreground'
        )}
      >
        {t.health}
      </span>
    </span>
    <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
  </div>
);

const PROGRESS = [
  {
    id: 'COD-1302',
    title: 'The scheduler reads the review decision per head',
    done: 4,
    steps: 5,
    next: 'Waiting for your approval on PR #1045',
    pr: [
      { label: 'CI', value: 'green', tone: 'ok' },
      { label: 'Copilot', value: '2 fixed', tone: 'ok' },
      { label: 'Mergeable', value: 'yes', tone: 'ok' }
    ]
  },
  {
    id: 'COD-1303',
    title: 'agent-host image pins Node 22.12',
    done: 2,
    steps: 4,
    next: 'Step 3: the image build in CI',
    pr: [
      { label: 'CI', value: 'running', tone: 'info' },
      { label: 'Copilot', value: 'pending', tone: 'muted' },
      { label: 'Mergeable', value: 'yes', tone: 'ok' }
    ]
  }
] as const;

// ---- The boards ------------------------------------------------------------------------------

const Home = () => (
  <Shell
    screen="home"
    title="CDWR Desk"
    aside={
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className={toneDot({ tone: 'ok' })} aria-hidden="true" />
        synced 1m ago
      </span>
    }
  >
    <div className="grid grid-cols-4 gap-2">
      {[
        { n: MUST.length, label: 'Waiting on me', tone: 'text-warn-text' },
        { n: 23, label: 'Not ready', tone: 'text-foreground' },
        { n: 1, label: 'App failing', tone: 'text-bad-text' },
        { n: 2, label: 'In progress', tone: 'text-foreground' }
      ].map((s) => (
        <Card key={s.label} className="gap-0.5 px-2.5 py-2">
          <span className={cn('font-mono text-xl font-semibold', s.tone)}>
            {s.n}
          </span>
          <span className="text-[11px] leading-tight text-muted-foreground">
            {s.label}
          </span>
        </Card>
      ))}
    </div>
    <Section
      title="Waiting on me"
      count={MUST.length}
      more={`All ${MUST.length}`}
    >
      <Card className="gap-0 py-0">
        {MUST.slice(0, 5).map((i) => (
          <Row
            key={i.id + i.kind}
            badge={i.kind}
            tone={i.tone}
            id={i.id.replace('PR #', '#')}
            title={i.title}
            end={i.age}
          />
        ))}
      </Card>
      <AgentLine />
    </Section>
    <Section title="Ticket progress" count={PROGRESS.length}>
      <Card className="gap-0 py-0">
        {PROGRESS.map((p) => (
          <Row
            key={p.id}
            badge={`${p.done}/${p.steps}`}
            tone={p.pr[0].tone}
            id={p.id}
            title={p.next}
            end={`CI ${p.pr[0].value}`}
          />
        ))}
      </Card>
    </Section>
    <Section title="Platform" more="6 apps">
      <Card className="gap-0 py-0">
        <Row
          badge="cms"
          tone="bad"
          id="codeware"
          title="Deploy failed 4f2a1c9 · 500 · 3 Sentry"
          end="12m"
        />
        <div className="border-t px-3 py-2 text-xs text-muted-foreground">
          5 more healthy, 1 deploying · 23 not ready, 4 to dismiss
        </div>
      </Card>
    </Section>
  </Shell>
);

const Waiting = () => {
  const groups = [...new Set(MUST.map((i) => i.urgency ?? ''))];
  return (
    <Shell
      screen="waiting"
      title="Waiting on me"
      aside={
        <span className="font-mono text-xs text-muted-foreground">
          {MUST.length}
        </span>
      }
    >
      {groups.map((g) => (
        <Section
          key={g}
          title={g}
          count={MUST.filter((i) => i.urgency === g).length}
        >
          {MUST.filter((i) => i.urgency === g).map((i) => (
            <ItemCard key={i.id + i.kind} item={i} />
          ))}
        </Section>
      ))}
      <AgentLine />
    </Shell>
  );
};

const MOVES = ['Later', 'Sharpen', 'Ask'] as const;

const Deck = () => (
  <Shell
    screen="deck"
    title="Not ready"
    aside={
      <Badge variant="muted" className="gap-1">
        To dismiss <span className="font-mono">4</span>
      </Badge>
    }
  >
    <div className="flex flex-wrap gap-1.5">
      {['Not ready 23', 'Suggestions 3', 'Refinements 5', 'Commands 1'].map(
        (d, n) => (
          <Badge key={d} variant={n === 0 ? 'secondary' : 'muted'}>
            {d}
          </Badge>
        )
      )}
    </div>
    <p className="text-xs text-muted-foreground">
      1 of 23 · open question to you first, then unblocked, flagged, stale, the
      rest
    </p>
    <div className="relative pt-3">
      <div className="absolute inset-x-6 top-0 h-6 rounded-xl border bg-card/40" />
      <div className="absolute inset-x-3 top-1.5 h-6 rounded-xl border bg-card/70" />
      <Card className="relative gap-3 px-4 py-4" data-deck-card>
        <div className="flex items-center gap-2">
          <StatusBadge tone="info">Open question</StatusBadge>
          <span className="font-mono text-xs font-semibold">COD-1312</span>
          <span className="ml-auto font-mono text-xs text-muted-foreground">
            41d
          </span>
        </div>
        <h3 className="text-lg leading-snug font-semibold">
          Tenant sites keep their own robots.txt instead of the shared one
        </h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Parent</dt>
          <dd>COD-1313 Shared site files</dd>
          <dt className="text-muted-foreground">Blockers</dt>
          <dd>
            none open ·{' '}
            <span className="text-muted-foreground line-through">COD-1314</span>{' '}
            done
          </dd>
          <dt className="text-muted-foreground">Asks you</dt>
          <dd>Should moon keep its own file?</dd>
        </dl>
        <div className="rounded-md border bg-muted/40 p-3 text-xs">
          <span className="font-medium">Daily review: </span>
          <span className="text-muted-foreground">
            Vague. No definition of done, and the shared file landed in
            COD-1315.
          </span>
        </div>
      </Card>
    </div>
    <Button size="lg" className="w-full">
      Ready
    </Button>
    <div className="grid grid-cols-3 gap-2">
      {MOVES.map((m) => (
        <Button key={m} variant="outline" size="sm">
          {m}
        </Button>
      ))}
    </div>
    <div className="flex items-center gap-3 border-t pt-3">
      <p className="flex-1 text-xs text-muted-foreground">
        Dismiss sends it to the pile; nothing changes in Linear until Apply.
      </p>
      <Button variant="ghost" size="sm" className="text-bad-text">
        <Trash2 data-icon="inline-start" />
        Dismiss
      </Button>
    </div>
    <p className="text-xs text-muted-foreground">
      Ready adds agent:ready as your label. Later snoozes until a date or until
      the ticket changes. No swipe: the screen edge stays iOS back.
    </p>
  </Shell>
);

const PILE = [
  {
    id: 'COD-1312',
    title: 'Tenant sites keep their own robots.txt instead of the shared one',
    reason: 'Superseded by COD-1315'
  },
  {
    id: 'COD-1316',
    title: 'Remix web app: loader errors show a blank page',
    reason: 'apps/web is retired'
  },
  {
    id: 'COD-1317',
    title: 'Remix web app: image sizes for the hero',
    reason: 'apps/web is retired'
  },
  {
    id: 'COD-1318',
    title: 'Look into a second Postgres region',
    reason: 'Not worth it now'
  }
];

const Pile = () => (
  <Shell
    screen="pile"
    title="To dismiss"
    back
    aside={<span className="font-mono text-xs text-muted-foreground">4</span>}
  >
    <p className="text-xs text-muted-foreground">
      Kept between sessions. Check the reasons, then Apply cancels them in
      Linear with the reason as a comment.
    </p>
    <Card className="gap-0 py-0">
      {PILE.map((p) => (
        <div
          key={p.id}
          className="grid grid-cols-[1fr_auto] items-start gap-x-3 gap-y-1 border-t px-4 py-3 first:border-t-0"
        >
          <span className="font-mono text-xs font-semibold">{p.id}</span>
          <Button variant="ghost" size="xs" className="row-span-3">
            <Undo2 data-icon="inline-start" />
            Undo
          </Button>
          <span className="text-sm leading-snug">{p.title}</span>
          <span className="text-xs text-muted-foreground">
            Reason: {p.reason}
          </span>
        </div>
      ))}
    </Card>
    <Card className="gap-2 px-4 py-3">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <CloudCog className="size-3.5" aria-hidden="true" />
        Pattern in the pile
      </div>
      <p className="text-sm">
        Two of these are about the retired Remix app. Five more open tickets
        name apps/web.
      </p>
      <div className="flex">
        <AskButton />
      </div>
    </Card>
    <Button size="lg" className="w-full">
      Apply: dismiss 4 tickets
    </Button>
  </Shell>
);

const Platform = () => (
  <Shell
    screen="platform"
    title="Platform"
    aside={
      <span className="text-xs text-muted-foreground">5 of 6 healthy</span>
    }
  >
    <Card className="gap-0 py-0">
      {TENANTS.map((t) => (
        <TenantRow key={t.name + t.app} t={t} />
      ))}
    </Card>
    <p className="text-xs text-muted-foreground">
      One line per app: deploy, health, open Sentry issues. Tap a line for
      restart, rollback and the gate.
    </p>
  </Shell>
);

const Overlay = () => <div className="fixed inset-0 z-20 bg-black/60" />;

const TenantSheet = () => (
  <div className="fixed inset-x-0 bottom-0 z-30 grid gap-4 rounded-t-2xl border-t bg-background p-4 pb-8">
    <div className="mx-auto h-1 w-10 rounded-full bg-muted" />
    <div className="grid gap-1">
      <div className="flex items-center gap-2">
        <span className={toneDot({ tone: 'bad' })} aria-hidden="true" />
        <h2 className="text-base font-semibold">codeware · cms</h2>
        <span className="ml-auto font-mono text-xs text-muted-foreground">
          cdwr-cms-codeware
        </span>
      </div>
      <p className="text-bad-text text-xs">
        Deploy of 4f2a1c9 failed 12m ago · health 500 · 3 Sentry issues
      </p>
      <p className="text-xs text-muted-foreground">
        Running 9b1e07d, deployed 2d ago
      </p>
    </div>
    <div className="grid gap-2">
      <Button variant="outline" className="justify-start">
        <RotateCcw data-icon="inline-start" />
        Restart
        <span className="ml-auto text-xs text-muted-foreground">
          2 machines
        </span>
      </Button>
      <Button variant="outline" className="justify-start">
        <History data-icon="inline-start" />
        Roll back to 9b1e07d
        <span className="ml-auto text-xs text-muted-foreground">2d ago</span>
      </Button>
      <Button variant="outline" className="justify-start">
        <LockOpen data-icon="inline-start" />
        Open the site gate
        <span className="ml-auto text-xs text-muted-foreground">
          gate closed now
        </span>
      </Button>
    </div>
    <div className="grid gap-1 text-xs">
      <span className="font-medium">Open Sentry issues</span>
      <span className="text-muted-foreground">
        CMS-3F TypeError in seed hook · 41 events
      </span>
      <span className="text-muted-foreground">
        CMS-3G Postgres connection refused · 12 events
      </span>
      <span className="text-muted-foreground">
        CMS-3H 500 on /api/health · 8 events
      </span>
    </div>
    <p className="text-xs text-muted-foreground">
      Each action asks you to confirm first.
    </p>
  </div>
);

const TenantBoard = ({ confirm }: { confirm?: 'rollback' | 'gate' }) => (
  <>
    <Platform />
    <Overlay />
    <TenantSheet />
    {confirm === 'rollback' ? (
      <ConfirmStep
        title="Roll back cdwr-cms-codeware?"
        body="Production goes back to 9b1e07d, the release before the failed deploy."
        action="Roll back"
      />
    ) : confirm === 'gate' ? (
      <ConfirmStep
        title="Open the site gate on codeware?"
        body="The site answers everyone without the gate password, for cms and headless alike."
        action="Open the gate"
      />
    ) : null}
  </>
);

/** The one confirm step for every production action: type the tenant's name */
const ConfirmStep = ({
  title,
  body,
  action
}: {
  title: string;
  body: string;
  action: string;
}) => (
  <>
    <div className="fixed inset-0 z-40 bg-black/50" />
    <Card className="fixed inset-x-4 top-1/3 z-50 gap-3 px-4 py-4">
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">
        {body} The desk sends it as a command; the scheduler runs it on its next
        tick.
      </p>
      <p className="text-xs text-muted-foreground">
        Type <span className="font-mono text-foreground">codeware</span> to
        confirm
      </p>
      <div className="rounded-md border px-3 py-2 font-mono text-sm">
        codeware
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="outline">Cancel</Button>
        <Button variant="destructive">{action}</Button>
      </div>
    </Card>
  </>
);

const Who = ({
  name,
  at,
  agent
}: {
  name: string;
  at: string;
  agent?: boolean;
}) => (
  <div
    className={cn(
      'flex items-center gap-2 text-xs',
      agent ? null : 'flex-row-reverse self-end'
    )}
  >
    <span
      className={cn(
        'flex size-6 items-center justify-center rounded-full text-xs font-medium',
        agent
          ? 'bg-primary/15 text-primary'
          : 'bg-secondary text-secondary-foreground'
      )}
    >
      {agent ? <CloudCog className="size-3.5" aria-hidden="true" /> : 'HF'}
    </span>
    <span className="font-medium">{name}</span>
    <span className="text-muted-foreground">{at}</span>
  </div>
);

const Ask = ({ confirm }: { confirm?: boolean }) => (
  <Shell
    screen="ask"
    title="Ask"
    back
    aside={
      <Badge variant="muted" className="font-mono">
        COD-1301
      </Badge>
    }
  >
    <Card className="gap-1 px-3 py-2 text-xs">
      <span className="text-muted-foreground">Asked from</span>
      <span>
        <StatusBadge tone="bad">Deploy failed</StatusBadge> cdwr-cms-codeware
        did not answer its health check after the deploy
      </span>
    </Card>
    <Message from="user" className="gap-1">
      <Who name="You" at="09:41" />
      <MessageContent>Why did it fail, and what do I do?</MessageContent>
    </Message>
    <Message from="assistant" className="max-w-full gap-2">
      <Who name="Agent" at="09:42" agent />
      <MessageContent>
        The new release reads TENANT_MAIL_FROM at boot, and codeware has no
        value for it, so the health check gets a 500. The other tenants have it.
        Production still runs 9b1e07d. Three ways forward:
      </MessageContent>
      <Confirmation
        state="approval-requested"
        approval={{ id: 'c1' }}
        className="bg-card ring-1 ring-border"
        data-command-card
      >
        <ConfirmationTitle className="text-sm font-semibold text-foreground">
          Copy codeware's MAIL_FROM to TENANT_MAIL_FROM, then restart
        </ConfirmationTitle>
        <ConfirmationRequest className="grid gap-2">
          <span className="text-warn-text flex items-center gap-1.5 text-xs">
            <ShieldAlert className="size-3.5" aria-hidden="true" />
            Production · Send asks you to type codeware first
          </span>
          <CommandDetails
            text={
              'secret-copy {"env":"production","folder":"/tenants/codeware/apps/cms","from":"MAIL_FROM","to":"TENANT_MAIL_FROM"}'
            }
          />
        </ConfirmationRequest>
        <ConfirmationActions className="self-start">
          <ConfirmationAction>Send…</ConfirmationAction>
          <ConfirmationAction variant="outline">Dismiss</ConfirmationAction>
        </ConfirmationActions>
      </Confirmation>
      <Card className="gap-3 px-4 py-3 ring-border" data-ticket-draft>
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <FilePlus className="size-3.5" aria-hidden="true" />
          Ticket draft
        </div>
        <h3 className="text-sm leading-snug font-semibold">
          The cms boots without TENANT_MAIL_FROM and falls back to the platform
          sender
        </h3>
        <p className="text-sm text-muted-foreground">
          A missing optional value should never fail the health check. Done when
          a tenant without it boots and sends from the platform address.
        </p>
        <div className="flex">
          <Button size="sm">File ticket</Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Nothing is filed until you press File.
        </p>
      </Card>
      <Card className="gap-3 px-4 py-3 ring-border" data-ticket-edit>
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <FilePen className="size-3.5" aria-hidden="true" />
          Edit to COD-1319 · Tenant mail settings
        </div>
        <p className="text-sm">Add a Done-when line to its report:</p>
        <div className="grid gap-0.5 rounded-md bg-muted/50 px-3 py-2 font-mono text-xs">
          <span className="text-bad-text">- Done when it works.</span>
          <span className="text-ok-text">
            + Done when every tenant folder has TENANT_MAIL_FROM, checked by
            cdwr infisical diff.
          </span>
        </div>
        <div className="flex gap-2">
          <Button size="sm">Accept edit</Button>
          <Button size="sm" variant="outline">
            Dismiss
          </Button>
        </div>
      </Card>
    </Message>
    <div className="h-14" />
    <div
      data-composer
      className="fixed inset-x-4 bottom-20 z-10 flex items-end gap-2 rounded-xl border bg-card p-2"
    >
      <Textarea
        rows={1}
        placeholder="Ask about COD-1301…"
        className="min-h-9 resize-none border-0 bg-transparent"
      />
      <Button size="icon" aria-label="Send">
        <ArrowUp />
      </Button>
    </div>
    {confirm ? (
      <ConfirmStep
        title="Copy MAIL_FROM to TENANT_MAIL_FROM and restart cdwr-cms-codeware?"
        body="Writes a new key in codeware's production cms folder, then restarts the app."
        action="Send"
      />
    ) : null}
  </Shell>
);

const BOARDS: Record<Screen, () => ReactNode> = {
  home: Home,
  waiting: Waiting,
  deck: Deck,
  pile: Pile,
  platform: Platform,
  tenant: () => <TenantBoard />,
  confirm: () => <TenantBoard confirm="rollback" />,
  gate: () => <TenantBoard confirm="gate" />,
  ask: () => <Ask />,
  'ask-confirm': () => <Ask confirm />
};

const screen = (new URLSearchParams(location.search).get('screen') ??
  'home') as Screen;
const Board = BOARDS[screen] ?? Home;

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing from the page');
createRoot(root).render(
  <StrictMode>
    <Board />
  </StrictMode>
);
