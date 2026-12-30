import { cn } from '@codeware/shared/util/ui';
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

/**
 * A ticket or PR id: small and muted. With an `href` it is a link, which keeps its underline
 * (Preflight takes it off links); without, a plain span. It keeps a gap before a title; an
 * id inside a sentence is `inline` and has none
 */
const MonoId = ({
  inline,
  href,
  children
}: {
  inline?: boolean;
  href?: string;
  children: ReactNode;
}) => {
  const className = cn(
    'id font-mono text-xs font-normal text-muted-foreground',
    !inline && 'mr-1.5',
    href && 'underline'
  );
  return href ? (
    <a
      className={className}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  ) : (
    <span className={className}>{children}</span>
  );
};

const PRN_TONE: Record<PrTone, string> = {
  neutral: 'text-info-text',
  ok: 'text-ok-text',
  wait: 'text-warn-text',
  bad: 'text-bad-text'
};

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
    <MonoId inline={inline} href={LINEAR_ISSUE + id}>
      {id}
    </MonoId>
  ) : (
    <MonoId inline={inline}>{id || NONE}</MonoId>
  );

/** A title that is a button, not a link: the title's look without the button's frame */
const TitleButton = ({
  onClick,
  children
}: {
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    className="title cursor-pointer border-0 bg-transparent p-0 text-left font-medium wrap-anywhere text-foreground hover:underline"
    onClick={onClick}
  >
    {children}
  </button>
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
}) => <TitleButton onClick={() => onOpen(id)}>{children}</TitleButton>;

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
      className={`prn font-mono text-xs font-medium tabular-nums hover:underline ${PRN_TONE[tone ?? 'neutral']}${tone && tone !== 'neutral' ? ' ' + tone : ''}`}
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
    <MonoId inline={inline} href={GH_PR + n}>
      #{n}
    </MonoId>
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
  title,
  ageClassName,
  children
}: {
  m: Pick<Model, 'agentPrs'>;
  details: ReadonlyMap<string, Detail>;
  x: { ticket: string; pr?: PrRef | null };
  now: Date;
  /** The pill's tooltip */
  title?: string;
  /** How the age reads where no parent styles it */
  ageClassName?: string;
  children?: ReactNode;
}) => {
  const { tone, text, age } = prPillData(m, details, x, now);
  return (
    <>
      <StatusBadge tone={PILL_TONE[tone]} title={title}>
        {text}
      </StatusBadge>
      {children}
      {age === null ? null : <time className={ageClassName}>{age}</time>}
    </>
  );
};
