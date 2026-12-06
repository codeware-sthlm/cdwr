import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle
} from '@codeware/shared/ui/shadcn/components/empty';

import type { Model, SentryRow } from '../model';

import { HEAD, PANEL } from './card-ui';

// The Sentry card, on the Agent health card's plain frame: the open `sentry` tickets with the triage run's verdict, each with what is left to do. None of it counts as waiting on you

const LINK =
  'flex-none text-[11px] text-[color:var(--desk-muted)] underline hover:text-[color:var(--fg)]';

/** One line per ticket: the verdict, where it fails, and the links to the ticket and to Sentry */
const Row = ({ r }: { r: SentryRow }) => (
  <li className="srow flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-[var(--r-row)] border border-[color:var(--line)] bg-transparent px-3.5 py-2 text-[12px] text-[color:var(--fg)] max-[600px]:px-3">
    <span className="verdict flex-none font-[family-name:var(--font-mono)] text-[11px] font-semibold uppercase">
      {r.verdict === null ? '–' : r.verdict}
    </span>
    <span className="short-id flex-none font-[family-name:var(--font-mono)] text-[12px] font-semibold text-[color:var(--desk-muted)]">
      {r.shortId ?? '–'}
    </span>
    <span className="tenant flex-none text-[color:var(--desk-muted)]">
      {r.tenant ?? '–'}
    </span>
    <span className="release flex-none font-[family-name:var(--font-mono)] text-[11px] text-[color:var(--desk-muted)]">
      {r.release ?? '–'}
    </span>
    {/* What fails, from the title without its short id */}
    <span className="what min-w-0 basis-full overflow-hidden text-ellipsis whitespace-nowrap">
      {r.shortId ? r.title.slice(r.shortId.length + 1).trim() : r.title}
    </span>
    <span className="todo min-w-0 flex-[1_1_auto] text-[color:var(--desk-muted)]">
      {r.todo}
    </span>
    <a className={LINK} href={r.url} target="_blank" rel="noopener noreferrer">
      {r.id}
    </a>
    {r.sentryUrl ? (
      <a
        className={LINK}
        href={r.sentryUrl}
        target="_blank"
        rel="noopener noreferrer"
      >
        Sentry
      </a>
    ) : null}
  </li>
);

/** The Sentry card; nothing without a sentry ticket. It opens no sheet: the links are its way in */
export const SentryCard = ({ m }: { m: Model }) =>
  m.sentry.length ? (
    <article className={`${PANEL} sentry-card`}>
      <div className={HEAD}>
        <h2 className="font-[family-name:var(--font-mono)] text-[11px] leading-[normal] font-medium tracking-[0.12em] text-[color:var(--desk-muted)] uppercase">
          Sentry · {m.sentry.length}
        </h2>
      </div>
      <ul className="srows flex flex-col gap-2">
        {m.sentry.map((r) => (
          <Row key={r.id} r={r} />
        ))}
      </ul>
    </article>
  ) : null;

/** The Sentry page: the card, or an empty state while no `sentry` ticket is open */
export const SentryPage = ({ m }: { m: Model }) =>
  m.sentry.length ? (
    <SentryCard m={m} />
  ) : (
    <Empty className="border">
      <EmptyHeader>
        <EmptyTitle>No Sentry tickets</EmptyTitle>
        <EmptyDescription>
          {m.runs
            ? 'The triage run opens one for each new production issue.'
            : 'Loading…'}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
