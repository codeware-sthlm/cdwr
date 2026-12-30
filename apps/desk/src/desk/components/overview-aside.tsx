import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';

import { NONE, planWhen, stockholmWhen, usd } from '../format';
import {
  type Coming,
  type ComingZone,
  type DecideKey,
  type DecideRow,
  type Digest,
  type FlowTarget,
  type Tally,
  sinceLabel
} from '../view/overview-flow';

/** The header of an aside card: its title, a muted note and an optional link at the right */
const Header = ({
  title,
  note,
  link
}: {
  title: string;
  note?: string;
  link?: { label: string; onClick: () => void };
}) => (
  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-4 pt-4 pb-3">
    <h2 className="text-sm font-semibold">{title}</h2>
    {note ? (
      <span className="text-xs text-muted-foreground">{note}</span>
    ) : null}
    {link ? (
      <Button
        type="button"
        variant="link"
        size="sm"
        className="ml-auto h-auto p-0 text-xs text-muted-foreground"
        onClick={link.onClick}
      >
        {link.label}
      </Button>
    ) : null}
  </div>
);

/** What each Decide row calls the thing that waits */
const DECIDE_LABEL = {
  'not-ready': 'Not ready',
  cinema: 'Ideas in the Cinema',
  refinement: 'Refinement proposals'
} as const satisfies Record<DecideKey, string>;

type DecideProps = {
  rows: readonly DecideRow[];
  onOpen: (target: FlowTarget) => void;
};

/** What waits for a decision and nothing breaks if it waits: a tile per source, each opening it */
export const DecideCard = ({ rows, onOpen }: DecideProps) => (
  <Card
    className="gap-0 py-0 ring-border"
    aria-label="Decide when you have time"
  >
    <Header
      title="Decide when you have time"
      note="nothing breaks if it waits"
    />
    <ul>
      {rows.map((r) => (
        <li key={r.key} className="border-t">
          <Button
            type="button"
            variant="ghost"
            className="h-auto w-full justify-start gap-3 rounded-none px-4 py-2.5 font-normal"
            data-decide={r.key}
            onClick={() => onOpen(r.link)}
          >
            <span className="font-mono text-lg font-semibold">
              {r.count === null ? NONE : r.count}
            </span>
            <span className="text-sm">{DECIDE_LABEL[r.key]}</span>
            {r.changed ? (
              <span className="ml-auto text-xs text-muted-foreground">
                {r.changed} changed today
              </span>
            ) : null}
          </Button>
        </li>
      ))}
    </ul>
  </Card>
);

/** A tally as text: `n`, `n+` when the source does not reach back to the mark, a dash while unloaded */
const tallyText = (t: Tally | null): string =>
  t === null ? NONE : `${t.value}${t.atLeast ? '+' : ''}`;

type SinceProps = {
  digest: Digest;
  now: Date;
  onActivity: () => void;
};

/** What happened since the Overview was last left, or in the last 24 hours without a mark */
export const SinceCard = ({ digest, now, onActivity }: SinceProps) => {
  const tiles: { label: string; value: string }[] = [
    { label: 'merged', value: tallyText(digest.merged) },
    { label: 'deployed', value: tallyText(digest.deployed) },
    { label: 'tickets filed', value: tallyText(digest.filed) },
    { label: 'new Sentry', value: tallyText(digest.sentry) },
    { label: 'agent runs', value: tallyText(digest.runs) },
    {
      label: 'spent',
      value:
        digest.spend === null
          ? NONE
          : `${usd(digest.spend.usd, 2)}${digest.spend.atLeast ? '+' : ''}`
    }
  ];
  return (
    <Card className="gap-0 py-0 ring-border" aria-label="Since you last looked">
      <Header
        title="Since you last looked"
        note={sinceLabel(digest, now)}
        link={{ label: 'Activity →', onClick: onActivity }}
      />
      <dl className="grid grid-cols-3 gap-px border-t bg-border">
        {tiles.map((t) => (
          <div
            key={t.label}
            className="flex flex-col-reverse gap-1 bg-card px-4 py-2.5"
          >
            <dt className="text-xs text-muted-foreground">{t.label}</dt>
            <dd className="font-mono text-lg leading-none font-semibold">
              {t.value}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
};

type ComingProps = {
  rows: readonly Coming[];
  now: Date;
  onOpen: (target: FlowTarget) => void;
};

/** How an entry's time reads in its zone */
const COMING_WHEN = {
  stockholm: stockholmWhen,
  local: planWhen
} as const satisfies Record<ComingZone, (at: Date, now: Date) => string>;

/** What is due, soonest first */
export const ComingUpCard = ({ rows, now, onOpen }: ComingProps) => (
  <Card className="gap-0 py-0 ring-border" aria-label="Coming up">
    <Header title="Coming up" />
    {rows.length === 0 ? (
      <p className="border-t px-4 py-4 text-sm text-muted-foreground">
        Nothing is due.
      </p>
    ) : (
      <ul>
        {rows.map((r) => (
          <li key={`${r.at}-${r.what}`} className="border-t">
            <Button
              type="button"
              variant="ghost"
              className="h-auto w-full justify-start gap-3 rounded-none px-4 py-2 font-normal"
              onClick={() => onOpen(r.link)}
            >
              <time className="w-20 shrink-0 text-left font-mono text-xs text-muted-foreground">
                {COMING_WHEN[r.zone](new Date(r.at), now)}
              </time>
              <span className="min-w-0 flex-1 truncate text-left text-sm">
                {r.what}
              </span>
            </Button>
          </li>
        ))}
      </ul>
    )}
  </Card>
);
