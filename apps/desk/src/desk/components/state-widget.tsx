import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { Progress } from '@codeware/shared/ui/shadcn/components/progress';
import { cva } from 'class-variance-authority';
import { CircleAlert, CircleX, Minus } from 'lucide-react';
import type { ReactNode } from 'react';

import { hhmm } from '../format';
import { PAGE_TITLE, type Page } from '../view/nav';
import type { AgentWidget, StateWidget, Tone } from '../view/overview';

import { PAGE_ICON } from './nav-icons';

const card = cva(
  'relative gap-2.5 px-4 py-3.5 max-md:gap-1.5 max-md:px-3 max-md:py-3',
  {
    variants: {
      tone: {
        ok: 'hover:ring-foreground/25',
        unknown: 'hover:ring-foreground/25',
        motion: 'bg-info/5 ring-info/40',
        warn: 'bg-warn/5 ring-warn/40',
        bad: 'bg-bad/6 ring-bad/50'
      }
    }
  }
);

const headline = cva(
  'text-[17px] leading-tight font-semibold tracking-tight max-md:text-[15px]',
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
      true: '*:data-[slot=progress-indicator]:bg-warn',
      false: ''
    }
  }
});

/** The sketched check of a widget with nothing wrong */
const OkMark = () => (
  <svg
    className="text-ok-text ml-auto size-[18px] flex-none opacity-70 max-md:size-4"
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
const Mark = ({ tone }: { tone: Tone }) => {
  switch (tone) {
    case 'ok':
      return <OkMark />;
    case 'motion':
      return (
        <svg
          className="text-info-text ml-auto size-[18px] flex-none motion-safe:animate-[spin_1.1s_linear_infinite]"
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
          className="text-warn-text ml-auto size-[18px] flex-none"
          aria-label="needs a look"
        />
      );
    case 'bad':
      return (
        <CircleX
          className="text-bad-text ml-auto size-[18px] flex-none"
          aria-label="failing"
        />
      );
    case 'unknown':
      return (
        <Minus
          className="text-muted-foreground ml-auto size-[18px] flex-none"
          aria-label="unknown"
        />
      );
  }
};

type Props = {
  widget: StateWidget;
  onPage: (page: Page) => void;
  /** The widget's buttons, above the page's link */
  actions: ReactNode;
};

/** One of the Overview's four state cards: a link to its page, its headline, the fixed facts and the one action */
export const StateWidgetCard = ({ widget: w, onPage, actions }: Props) => {
  const Icon = PAGE_ICON[w.part];
  const bars = 'bars' in w ? (w as AgentWidget).bars : null;
  const fact = (label: string) => w.facts.find((f) => f.label === label);
  const line =
    w.part === 'agent'
      ? ['step', 'host', 'time']
          .map((l) => fact(l)?.value)
          .filter((v): v is string => !!v && v !== '–')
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
      <div className="text-muted-foreground flex items-center gap-2 text-[12.5px] font-medium max-md:text-[11.5px]">
        <Icon className="size-3.5 flex-none" />
        <a
          className="after:absolute after:inset-0 after:content-['']"
          href={`#/${w.part}`}
          aria-label={`Open ${PAGE_TITLE[w.part]}`}
          onClick={(e) => {
            e.preventDefault();
            onPage(w.part);
          }}
        >
          {PAGE_TITLE[w.part]}
        </a>
        <Mark tone={w.tone} />
      </div>
      <div className={headline({ tone: w.tone })}>{w.headline}</div>
      {bars ? (
        <div className="text-muted-foreground flex flex-col gap-1 text-[12.5px] max-md:text-[11.5px]">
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
          <div className="grid grid-cols-3 gap-2 max-md:hidden">
            {w.facts.map((f) => (
              <div key={f.label}>
                <b className={factValue({ tone: f.tone ?? 'ok' })}>{f.value}</b>
                <span className="text-muted-foreground mt-0.5 block text-[11px]">
                  {f.label}
                </span>
              </div>
            ))}
          </div>
          <p className="text-muted-foreground truncate text-[11.5px] md:hidden">
            {w.facts
              .slice(0, 3)
              .map((f) => `${f.value} ${f.label}`)
              .join(' · ')}
          </p>
        </>
      )}
      {note || actions ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {note ? (
            <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
              {note}
            </span>
          ) : null}
          {actions}
        </div>
      ) : null}
    </Card>
  );
};
