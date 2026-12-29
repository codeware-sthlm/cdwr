import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { shortAge } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import { CloudCog, Inbox, MessageCircle } from 'lucide-react';
import { useRef } from 'react';

import type { ChatThreadRow } from '../../supabase';
import type { AskItem } from '../chat-pins';
import { cardThreads } from '../view/card-threads';
import { type PhoneItem, type PhoneWaiting, agentLine } from '../view/phone';

import { CardChat } from './card-chat';
import { CardDetailsFold } from './card-details';
import { useItemHighlight } from './item-highlight';
import { PhoneActionButton, type PhoneActions } from './phone-action';
import { Nothing } from './states';
import { StatusBadge } from './status-badge';

// The Waiting on me page: what only you can settle, in groups by urgency, each as a card. Approve is
// a link to GitHub, Ready sends the deck's `ready` command, Ask opens the chat, Rerun and Merge on a
// stuck PR send a desk command, and a step no desk command covers says so.

/** The age of a wait as a short word; empty without one */
export const ageOf = (item: Pick<PhoneItem, 'age'>): string =>
  item.age === null ? '' : shortAge(item.age);

/** One waiting item: what it is, why it waits, how long, the next action and Ask */
export const PhoneCard = ({
  item,
  lit,
  now,
  onAsk,
  threads,
  ...actions
}: {
  item: PhoneItem;
  /** The clock the fold's ages count from; the current time without it */
  now?: Date;
  /** A link asked for this card: it shows a ring and fades */
  lit?: boolean;
  /** Opens a new chat thread about the item */
  onAsk: (item: AskItem) => void;
  /** The chat's threads; empty while unread */
  threads: readonly ChatThreadRow[];
} & PhoneActions) => {
  const open = cardThreads(threads, item.id).open;
  return (
    <Card
      className={cn(
        'min-w-0 gap-2 px-4 py-3 transition-colors duration-700',
        lit && 'bg-accent ring-1 ring-ring ring-inset'
      )}
      data-testid="phone-item"
      data-group={item.group}
      data-state={item.state}
      data-ticket={item.id}
      data-lit={lit ? 'true' : undefined}
    >
      <div className="flex min-w-0 items-center gap-2">
        <StatusBadge tone={item.tone}>{item.state}</StatusBadge>
        <span
          className="min-w-0 truncate font-mono text-xs font-semibold"
          data-id
        >
          {item.id}
        </span>
        {item.pr !== null ? (
          <span
            className="flex-none font-mono text-xs text-muted-foreground"
            data-pr
          >
            #{item.pr}
          </span>
        ) : null}
        <span className="ml-auto flex-none font-mono text-xs text-muted-foreground">
          {ageOf(item)}
        </span>
        <CardChat id={item.id} threads={threads} onPress={actions.onPress} />
      </div>
      <h3 className="text-sm leading-snug font-semibold wrap-anywhere">
        {item.title}
      </h3>
      <p className="text-xs wrap-anywhere text-muted-foreground">
        <span className="font-medium text-foreground">{item.kind}</span>
        {item.why ? ` · ${item.why}` : ''}
      </p>
      {item.fix ? (
        <p className="text-xs wrap-anywhere" data-fix>
          <span className="text-muted-foreground">Fix: </span>
          {item.fix}
        </p>
      ) : null}
      {item.command ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Command details</summary>
          <code className="mt-1 block rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs break-all">
            {item.command}
          </code>
        </details>
      ) : null}
      <CardDetailsFold
        details={item.details}
        pr={item.prDetails}
        url={item.url}
        now={now ?? new Date()}
      />
      <div className="flex min-w-0 items-center gap-2 pt-1">
        <PhoneActionButton action={item.action} {...actions} />
        <Button
          className="ml-auto"
          variant="outline"
          size="sm"
          onClick={() =>
            open === undefined
              ? onAsk({
                  id: item.id,
                  title: item.title,
                  kind: item.kind,
                  why: item.why || null
                })
              : actions.onPress({ kind: 'chat-thread', thread: open.id })
          }
        >
          <MessageCircle data-icon="inline-start" />
          Ask
        </Button>
      </div>
    </Card>
  );
};

/** The quiet line for what resolves itself: it opens to say why each does. Nothing without one */
export const AgentLine = ({ agent }: { agent: readonly PhoneItem[] }) =>
  agent.length ? (
    <details
      className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground"
      data-testid="agent-line"
    >
      <summary className="flex min-w-0 cursor-pointer items-center gap-1.5">
        <CloudCog className="size-3.5 flex-none" aria-hidden="true" />
        <span className="min-w-0 truncate">{agentLine(agent)}</span>
      </summary>
      <ul className="mt-2 grid gap-1">
        {agent.map((i) => (
          <li key={i.key} className="min-w-0 wrap-anywhere">
            <span className="font-mono">{i.id}</span> {i.why}
          </li>
        ))}
      </ul>
    </details>
  ) : null;

/** The full page: the groups of cards, then the Agent will handle line */
export const WaitingPage = ({
  waiting,
  loaded,
  item = null,
  now,
  threads,
  ...actions
}: {
  waiting: PhoneWaiting;
  /** The clock the folds' ages count from; the current time without it */
  now?: Date;
  /** The queue has been read */
  loaded: boolean;
  /** The ticket a Home row or a link (`#/waiting?item=COD-12`) asked for: scrolled to and lit for a moment */
  item?: { id: string; seq: number } | null;
  /** Opens a new chat thread about a card's item */
  onAsk: (item: AskItem) => void;
  /** The chat's threads; empty while unread */
  threads: readonly ChatThreadRow[];
} & PhoneActions) => {
  const root = useRef<HTMLDivElement>(null);
  const lit = useItemHighlight(root, item, loaded);
  return (
    <div
      ref={root}
      className="flex min-w-0 flex-col gap-4"
      data-testid="waiting-page"
    >
      {!loaded ? (
        <p className="text-sm text-muted-foreground" role="status">
          Loading…
        </p>
      ) : waiting.groups.length === 0 ? (
        <Nothing title="Nothing waits on you" icon={<Inbox />} />
      ) : (
        waiting.groups.map((g) => (
          <section
            key={g.id}
            className="grid min-w-0 gap-2"
            aria-label={g.title}
            data-group={g.id}
          >
            <div className="flex items-baseline gap-2">
              <h2 className="text-sm font-semibold">{g.title}</h2>
              <span className="font-mono text-xs text-muted-foreground">
                {g.items.length}
              </span>
            </div>
            {g.items.map((i) => (
              <PhoneCard
                key={i.key}
                item={i}
                lit={lit === i.id}
                now={now}
                threads={threads}
                {...actions}
              />
            ))}
          </section>
        ))
      )}
      <AgentLine agent={waiting.agent} />
    </div>
  );
};
