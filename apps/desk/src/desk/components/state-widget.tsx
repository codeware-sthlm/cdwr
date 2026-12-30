import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { Progress } from '@codeware/shared/ui/shadcn/components/progress';
import { cva } from 'class-variance-authority';
import {
  CircleAlert,
  CircleX,
  type LucideIcon,
  Minus,
  Rocket
} from 'lucide-react';
import type { ReactNode } from 'react';

import { NONE, hhmm } from '../format';
import { type SitesTab, hashOfSites } from '../state';
import type { Page } from '../view/nav';
import {
  type AgentWidget,
  type StateWidget,
  type Tone,
  WIDGET_PART
} from '../view/overview';

import { PAGE_ICON } from './nav-icons';

export const card = cva(
  'relative min-h-32 gap-2.5 p-4 max-md:min-h-24 max-md:gap-1.5',
  {
    variants: {
      tone: {
        ok: 'ring-border hover:ring-foreground/25',
        unknown: 'ring-border hover:ring-foreground/25',
        motion: 'bg-info/5 ring-info/40',
        warn: 'bg-warn/5 ring-warn/40',
        bad: 'bg-bad/5 ring-bad/50'
      }
    }
  }
);

export const headline = cva(
  'text-lg leading-tight font-semibold tracking-tight max-md:text-base',
  {
    variants: {
      tone: {
        ok: '',
        unknown: 'text-muted-foreground',
        motion: 'text-info-text',
        warn: 'text-warn-text',
        bad: 'text-bad-text'
      }
    }
  }
);

const factValue = cva('block font-mono text-sm leading-none font-semibold', {
  variants: {
    tone: {
      ok: '',
      unknown: '',
      motion: 'text-info-text',
      warn: 'text-warn-text',
      bad: 'text-bad-text'
    }
  }
});

const limit = cva('', {
  variants: {
    full: {
      true: 'indicator:bg-warn',
      false: ''
    }
  }
});

/** The sketched check of a widget with nothing wrong */
const OkMark = () => (
  <svg
    className="ml-auto size-4.5 flex-none text-ok-text opacity-70 max-md:size-4"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-label="all good"
    role="img"
  >
    <path d="M20.5 7.5c.3 2.4-.3 5.2-2.2 7.6-2.4 3-6.4 4.3-9.8 3.2-3-1-5.1-3.6-5-6.6.1-3.3 2.8-6 6.2-6.6 2.4-.4 4.6.3 6.2 1.6" />
    <path d="M8.5 11.5l3 3 8-9" />
  </svg>
);

/** The tone's mark in the title row: the check, a turning arc, an alert, a cross or a dash */
export const Mark = ({ tone }: { tone: Tone }) => {
  switch (tone) {
    case 'ok':
      return <OkMark />;
    case 'motion':
      return (
        <svg
          className="ml-auto size-4.5 flex-none text-info-text motion-safe:animate-spin"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          aria-label="in motion"
          role="img"
        >
          <path d="M21 12a9 9 0 1 1-6.2-8.6" />
        </svg>
      );
    case 'warn':
      return (
        <CircleAlert
          className="ml-auto size-4.5 flex-none text-warn-text"
          aria-label="needs a look"
        />
      );
    case 'bad':
      return (
        <CircleX
          className="ml-auto size-4.5 flex-none text-bad-text"
          aria-label="failing"
        />
      );
    case 'unknown':
      return (
        <Minus
          className="ml-auto size-4.5 flex-none text-muted-foreground"
          aria-label="unknown"
        />
      );
  }
};

/** A part's icon: its page's, and its own for a part that lives on a tab */
const PART_ICON: Record<StateWidget['part'], LucideIcon> = {
  sites: PAGE_ICON.sites,
  deploys: Rocket,
  database: PAGE_ICON.database,
  sentry: PAGE_ICON.sentry,
  agent: PAGE_ICON.agent
};

type Props = {
  widget: StateWidget;
  onPage: (page: Page, tab?: SitesTab) => void;
  /** The widget's buttons, above the page's link */
  actions: ReactNode;
};

/** One of the Overview's four state cards: a link to its page, its headline, the fixed facts and the one action */
export const StateWidgetCard = ({ widget: w, onPage, actions }: Props) => {
  const Icon = PART_ICON[w.part];
  const target: { title: string; page: Page; tab?: SitesTab } =
    WIDGET_PART[w.part];
  const bars = 'bars' in w ? (w as AgentWidget).bars : null;
  const fact = (label: string) => w.facts.find((f) => f.label === label);
  const line =
    w.part === 'agent'
      ? ['step', 'host', 'time']
          .map((l) => fact(l)?.value)
          .filter((v): v is string => !!v && v !== NONE)
          .join(' · ')
      : '';
  const note = [w.detail, w.since === null ? null : `since ${hhmm(w.since)}`]
    .filter(Boolean)
    .join(' · ');
  const full =
    bars !== null && bars.limit.max > 0 && bars.limit.used >= bars.limit.max;
  return (
    <Card
      className={card({ tone: w.tone })}
      data-widget={w.part}
      data-tone={w.tone}
    >
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Icon className="size-3.5 flex-none" />
        <a
          className="after:absolute after:inset-0"
          href={`#${target.tab ? hashOfSites({ tab: target.tab, key: null }) : `/${target.page}`}`}
          aria-label={`Open ${target.title}`}
          onClick={(e) => {
            e.preventDefault();
            if (target.tab) onPage(target.page, target.tab);
            else onPage(target.page);
          }}
        >
          {target.title}
        </a>
        <Mark tone={w.tone} />
      </div>
      <div className={headline({ tone: w.tone })}>{w.headline}</div>
      {bars ? (
        <div className="flex flex-col gap-1 text-xs text-muted-foreground">
          {line ? <span className="truncate">{line}</span> : null}
          <span className="flex items-center gap-2 max-md:hidden">
            <span className="whitespace-nowrap">
              limit {fact('limit')?.value}
            </span>
            <Progress
              className={limit({ full })}
              value={
                bars.limit.max > 0
                  ? (bars.limit.used / bars.limit.max) * 100
                  : 0
              }
              aria-label="Limit"
            />
            <span className="whitespace-nowrap">
              plan {fact('plan')?.value}
            </span>
          </span>
        </div>
      ) : (
        <>
          <div className="mt-1 grid grid-cols-3 gap-2 max-md:hidden">
            {w.facts.map((f) => (
              <div key={f.label}>
                <b className={factValue({ tone: f.tone ?? 'ok' })}>{f.value}</b>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {f.label}
                </span>
              </div>
            ))}
          </div>
          <p className="truncate text-xs text-muted-foreground md:hidden">
            {w.facts
              .slice(0, 3)
              .map((f) => `${f.value} ${f.label}`)
              .join(' · ')}
          </p>
        </>
      )}
      {note || actions ? (
        <div className="flex flex-wrap items-center gap-2">
          {note ? (
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {note}
            </span>
          ) : null}
          {actions}
        </div>
      ) : null}
    </Card>
  );
};
