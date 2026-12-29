import { cn } from '@codeware/shared/util/ui';
import { type ReactNode, useState } from 'react';

import { seenAgo } from '../format';
import type { CardDetails, DetailsLink } from '../types';
import type { PhoneProgressPr } from '../view/phone';

// The read-only Details fold of a phone card: what the ticket is, its report, the newest comment, its PR
// and the tickets around it. It sends no command, and it never starts a swipe of the deck it sits in.

const STATE_WORD: Record<string, string> = {
  triage: 'Triage',
  backlog: 'Backlog',
  unstarted: 'Todo',
  started: 'In progress',
  completed: 'Done',
  canceled: 'Canceled'
};

const PRIORITY_WORD = ['No priority', 'Urgent', 'High', 'Medium', 'Low'];

/** A description longer than this many characters or lines is clamped, with Show more */
const LONG_CHARS = 240;
const LONG_LINES = 4;

const CI_WORD = { green: 'green', running: 'running', failing: 'failing' };
const COPILOT_WORD = {
  none: 'not asked',
  requested: 'asked',
  reviewed: 'reviewed'
};
const MERGEABLE_WORD = {
  mergeable: 'mergeable',
  conflicting: 'conflicts with main',
  checking: 'checking'
};

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0 break-words" data-row={label}>
    <span className="text-muted-foreground">{label}: </span>
    {children}
  </div>
);

const linkText = (l: DetailsLink): string =>
  [
    l.ticket,
    ...(l.title ? [l.title] : []),
    ...(l.state ? [STATE_WORD[l.state] ?? l.state] : [])
  ].join(' · ');

const Links = ({ label, items }: { label: string; items: DetailsLink[] }) =>
  items.length === 0 ? null : (
    <Row label={label}>
      <ul className="grid gap-0.5">
        {items.map((l) => (
          <li key={l.ticket} className="min-w-0 break-words">
            {linkText(l)}
          </li>
        ))}
      </ul>
    </Row>
  );

const prLine = (pr: PhoneProgressPr): string =>
  [
    `#${pr.number}`,
    pr.ci === null ? null : `CI ${CI_WORD[pr.ci]}`,
    pr.copilot === null ? null : `Copilot ${COPILOT_WORD[pr.copilot]}`,
    pr.mergeable === null ? null : MERGEABLE_WORD[pr.mergeable],
    pr.threads === null
      ? null
      : `${pr.threads} unresolved ${pr.threads === 1 ? 'thread' : 'threads'}`
  ]
    .filter((x): x is string => x !== null)
    .join(' · ');

const isLong = (text: string): boolean =>
  text.length > LONG_CHARS || text.split('\n').length > LONG_LINES;

/**
 * A card's Details, shut until opened. Nothing shows without the queue view's details or a PR, so a
 * view from before them leaves the card as it was.
 */
export const CardDetailsFold = ({
  details,
  pr,
  url,
  now
}: {
  details: CardDetails | null;
  pr: PhoneProgressPr | null;
  /** The ticket's Linear page */
  url: string;
  now: Date;
}) => {
  const [more, setMore] = useState(false);
  if (details === null && pr === null) return null;
  const chips = [
    ...(details?.state ? [STATE_WORD[details.state] ?? details.state] : []),
    ...(details?.priority != null && details.priority > 0
      ? [PRIORITY_WORD[details.priority] ?? `Priority ${details.priority}`]
      : [])
  ];
  const description = details?.description?.trim() || null;
  const comment = details?.comment ?? null;
  const updated = seenAgo(details?.updatedAt, now);
  // A touch or press inside the fold belongs to the fold: the deck's swipe starts outside it
  const own = {
    onPointerDown: (e: { stopPropagation: () => void }) => e.stopPropagation(),
    onTouchStart: (e: { stopPropagation: () => void }) => e.stopPropagation()
  };
  return (
    <details
      className="min-w-0 text-xs text-muted-foreground"
      data-testid="card-details"
      data-no-swipe
      {...own}
    >
      <summary className="cursor-pointer">Details</summary>
      <div className="mt-2 grid min-w-0 gap-1.5 text-foreground">
        {chips.length > 0 || (details?.labels.length ?? 0) > 0 ? (
          <div
            className="flex min-w-0 flex-wrap items-center gap-1"
            data-row="status"
          >
            {chips.map((c) => (
              <span key={c} className="font-medium">
                {c}
              </span>
            ))}
            {(details?.labels ?? []).map((l) => (
              <span
                key={l}
                className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs break-all"
                data-label
              >
                {l}
              </span>
            ))}
          </div>
        ) : null}
        {description === null ? null : (
          <div className="min-w-0" data-row="description">
            <p
              className={cn(
                'break-words whitespace-pre-line',
                isLong(description) && !more && 'line-clamp-4'
              )}
            >
              {description}
            </p>
            {isLong(description) ? (
              <button
                type="button"
                className="mt-0.5 text-muted-foreground underline"
                aria-expanded={more}
                onClick={() => setMore(!more)}
              >
                {more ? 'Show less' : 'Show more'}
              </button>
            ) : null}
          </div>
        )}
        {comment === null ? null : (
          <div className="min-w-0 break-words" data-row="comment">
            <span className="text-muted-foreground">
              {comment.by === 'agent' ? 'Agent' : 'Håkan'}
              {seenAgo(comment.at, now) ? ` · ${seenAgo(comment.at, now)}` : ''}
              {': '}
            </span>
            <span className="whitespace-pre-line">{comment.text}</span>
          </div>
        )}
        {pr === null ? null : <Row label="PR">{prLine(pr)}</Row>}
        {details?.parent ? (
          <Links label="Parent" items={[details.parent]} />
        ) : null}
        <Links label="Sub-issues" items={details?.children ?? []} />
        <Links
          label="Blocked by"
          items={(details?.blockers ?? []).map((b) => ({ ...b, title: null }))}
        />
        {updated === '' ? null : <Row label="Last updated">{updated}</Row>}
        <a
          className="min-w-0 break-words underline"
          href={url}
          target="_blank"
          rel="noreferrer"
        >
          Open in Linear
        </a>
      </div>
    </details>
  );
};
