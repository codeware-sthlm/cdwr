import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { shortAge } from '@codeware/shared/util/platform-problems';
import type { ReactNode } from 'react';

import type { ChatThreadRow } from '../../supabase';
import { LINEAR_ISSUE } from '../constants';
import type { NotReadyCard } from '../view/deck';
import type { Press } from '../view/needs-buttons';

import { CardChat } from './card-chat';
import { CardDetailsFold } from './card-details';
import { StatusBadge } from './status-badge';

/** The age of a card's ticket as a short word; empty without a date */
const ageOf = (iso: string | null, now: Date): string => {
  const at = iso === null ? NaN : Date.parse(iso);
  return Number.isNaN(at)
    ? ''
    : shortAge(Math.max(0, (now.getTime() - at) / 60_000));
};

/** `filed 3d`, and `filed 3d · changed 2h` when the ticket was rewritten and the ages differ */
export const agesOf = (
  card: Pick<NotReadyCard, 'createdAt' | 'changedAt'>,
  now: Date
): string => {
  const filed = ageOf(card.createdAt, now);
  const changed = ageOf(card.changedAt, now);
  const text = filed === '' ? '' : `filed ${filed}`;
  return changed === '' || changed === filed
    ? text
    : `${text}${text === '' ? '' : ' · '}changed ${changed}`;
};

/** A Sentry card's verdict as its badge says it; `unread` counts as a bug */
const verdictOf = (card: NotReadyCard): 'bug' | 'transient' | 'noise' | null =>
  card.verdict === null
    ? null
    : card.verdict === 'unread'
      ? 'bug'
      : card.verdict;

/**
 * A deck's card of one ticket: why it comes first, its id and age, the title in full, its parent and
 * blockers, what it asks you and the daily review's line, with the moves in the slot below.
 */
export const DeckCard = ({
  card,
  now,
  threads,
  onPress,
  moves,
  heading = true
}: {
  card: NotReadyCard;
  now: Date;
  threads: readonly ChatThreadRow[];
  onPress: (press: Press) => void;
  /** The buttons along the bottom */
  moves: ReactNode;
  /** Draws the title; a pane that titles the card itself leaves it out */
  heading?: boolean;
}) => {
  const verdict = verdictOf(card);
  return (
    <Card
      className="min-w-0 gap-3 px-4 py-4"
      data-testid="deck-card"
      data-ticket={card.ticket}
      data-bucket={card.bucket}
    >
      <p className="text-xs font-semibold text-warn-text" data-why-first>
        {card.whyFirst}
      </p>
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate font-mono text-xs font-semibold">
          {card.ticket}
        </span>
        {verdict === null ? null : (
          <span data-verdict={verdict}>
            <StatusBadge tone={verdict === 'bug' ? 'bad' : 'muted'}>
              Sentry: {verdict}
            </StatusBadge>
          </span>
        )}
        <span
          className="ml-auto flex-none font-mono text-xs text-muted-foreground"
          data-age
        >
          {agesOf(card, now)}
        </span>
        <CardChat id={card.ticket} threads={threads} onPress={onPress} />
      </div>
      {heading ? (
        <h2 className="text-base leading-snug font-semibold wrap-anywhere">
          {card.title}
        </h2>
      ) : null}
      {card.parent === null ? null : (
        <p className="text-xs wrap-anywhere text-muted-foreground" data-parent>
          Under <span className="font-mono">{card.parent.ticket}</span>
          {card.parent.title ? ` ${card.parent.title}` : ''}
        </p>
      )}
      {card.blockers.length === 0 ? null : (
        <p
          className="text-xs wrap-anywhere text-muted-foreground"
          data-blockers
        >
          Blocked by{' '}
          <span className="font-mono">{card.blockers.join(', ')}</span>
        </p>
      )}
      {card.asks === null ? null : (
        <p className="text-sm wrap-anywhere" data-asks>
          <span className="text-muted-foreground">Asks you: </span>
          {card.asks}
        </p>
      )}
      {card.reviewLine === null ? null : (
        <p className="text-xs wrap-anywhere text-muted-foreground" data-review>
          <span className="font-medium text-foreground">Daily review: </span>
          {card.reviewLine}
        </p>
      )}
      <CardDetailsFold
        details={card.details}
        pr={card.pr}
        url={LINEAR_ISSUE + card.ticket}
        now={now}
      />
      <div className="flex flex-col gap-2 pt-1" data-moves>
        {moves}
      </div>
    </Card>
  );
};
