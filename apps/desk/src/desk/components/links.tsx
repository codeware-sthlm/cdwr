import type { ReactNode } from 'react';

import { GH_PR, LINEAR_ISSUE } from '../constants';
import { NONE, tidy } from '../format';
import type { Model } from '../model';
import type { Detail } from '../state';
import type { PrRef } from '../types';
import { isTicketId } from '../view/ids';
import { type PrTone, prPillData } from '../view/pr';
import type { StatusTone } from '../view/queue';

import { StatusBadge } from './status-badge';

// The desk's links, pills and chips: ticket ids, pull requests and Linear text

/** A ticket or PR id: small and muted; `ID_GAP` adds the gap before a title */
const ID = 'id font-mono text-xs font-normal text-muted-foreground';
/** The gap an id keeps before a title; an id inside a sentence has none */
const ID_GAP = 'mr-1.5';
const idClass = (inline?: boolean) => (inline ? ID : `${ID} ${ID_GAP}`);
/** An id link: Preflight takes the underline off links, and an id keeps it */
const idLinkClass = (inline?: boolean) => `${idClass(inline)} underline`;

/** A PR number in the accent colour of its live state */
const PRN = 'prn font-mono text-xs font-medium tabular-nums hover:underline';
const PRN_TONE: Record<PrTone, string> = {
  neutral: 'text-info-text',
  ok: 'text-ok-text',
  wait: 'text-warn-text',
  bad: 'text-bad-text'
};

/** A title that is a button, not a link: the title's look without the button's frame */
const TITLE_BUTTON =
  'title cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-foreground wrap-anywhere hover:underline';

const PILL_TONE: Record<PrTone, StatusTone> = {
  wait: 'warn',
  ok: 'ok',
  bad: 'bad',
  neutral: 'muted'
};

/** A ticket id as a link to Linear; anything else as a plain id, a dash when empty. `inline` drops the gap, for an id in a sentence */
export const IdLink = ({
  id = '',
  inline
}: {
  id?: string;
  inline?: boolean;
}) =>
  isTicketId(id) ? (
    <a
      className={idLinkClass(inline)}
      href={LINEAR_ISSUE + id}
      target="_blank"
      rel="noopener noreferrer"
    >
      {id}
    </a>
  ) : (
    <span className={idClass(inline)}>{id || NONE}</span>
  );

/** A ticket's title as a button that opens the ticket pane for `id` */
export const TicketButton = ({
  id,
  children,
  onOpen
}: {
  id: string;
  children: ReactNode;
  onOpen: (id: string) => void;
}) => (
  <button type="button" className={TITLE_BUTTON} onClick={() => onOpen(id)}>
    {children}
  </button>
);

/** The pull request's number as a link, tinted by its live tone; nothing without one */
export const Prn = ({
  n,
  tone
}: {
  n: PrRef | null | undefined;
  tone?: PrTone;
}) =>
  n ? (
    <a
      className={`${PRN} ${PRN_TONE[tone ?? 'neutral']}${tone && tone !== 'neutral' ? ' ' + tone : ''}`}
      href={GH_PR + n}
      target="_blank"
      rel="noopener noreferrer"
      title={`Pull request ${n}`}
    >
      #{n}
    </a>
  ) : null;

/** The pull request as a plain id link; nothing without one */
export const PrLink = ({
  n,
  inline
}: {
  n: PrRef | null | undefined;
  inline?: boolean;
}) =>
  n ? (
    <a
      className={idLinkClass(inline)}
      href={GH_PR + n}
      target="_blank"
      rel="noopener noreferrer"
    >
      #{n}
    </a>
  ) : null;

// The team's ids only: free text also holds UTF-8 and SHA-256
const TEXT_ID = /(\bCOD-\d+\b)/;
const CODE_SPAN = /`([^`]+)`/;

/** Plain text with every ticket id in it linked */
export const LinkIds = ({ text }: { text: string }) => (
  <>
    {text.split(TEXT_ID).map((part, i) =>
      // split with a capture group puts the ids at the odd indexes
      i % 2 ? <IdLink key={i} id={part} inline /> : part
    )}
  </>
);

/** Text from Linear with its links named, `code` spans in <code>, ticket ids linked */
export const Inline = ({ text }: { text: string | null | undefined }) => (
  <>
    {tidy(text)
      .split(CODE_SPAN)
      .map((part, i) =>
        // split with a capture group puts the code spans at the odd indexes
        i % 2 ? (
          <code key={i}>
            <LinkIds text={part} />
          </code>
        ) : (
          <LinkIds key={i} text={part} />
        )
      )}
  </>
);

/** The PR's state pill and, when a github event landed, how long ago; `children` sit between the two */
export const PrPill = ({
  m,
  details,
  x,
  now,
  children
}: {
  m: Pick<Model, 'agentPrs'>;
  details: ReadonlyMap<string, Detail>;
  x: { ticket: string; pr?: PrRef | null };
  now: Date;
  children?: ReactNode;
}) => {
  const { tone, text, age } = prPillData(m, details, x, now);
  return (
    <>
      <StatusBadge tone={PILL_TONE[tone]}>{text}</StatusBadge>
      {children}
      {age === null ? null : <time>{age}</time>}
    </>
  );
};
