import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { shortAge } from '@codeware/shared/util/platform-problems';
import {
  CloudCog,
  ExternalLink,
  Inbox,
  Laptop,
  MessageCircle
} from 'lucide-react';

import type { Page } from '../view/nav';
import type { Press, RowButton } from '../view/needs-buttons';
import {
  type PhoneAction,
  type PhoneItem,
  type PhoneWaiting,
  agentLine
} from '../view/phone';

import { Nothing } from './states';
import { StatusBadge } from './status-badge';

// The Waiting on me page: what only you can settle, in groups by urgency, each as a card. Approve is
// a link to GitHub, Ready sends the deck's `ready` command, Ask opens the chat, Rerun and Merge on a
// stuck PR send a desk command, and a step no desk command covers says so.

type Actions = {
  /** Opens a page of the desk: the chat, or Sites */
  onPage: (page: Page) => void;
  /** A press on Ready: the first asks to confirm, the second sends */
  onReady?: (ticket: string) => void;
  /** The Rerun or Merge button's label, state and press for a stuck PR's action */
  prButton: (
    action: Extract<PhoneAction, { kind: 'rerun' | 'merge' }>
  ) => RowButton;
  /** Sends what a button's press asks for */
  onPress: (press: Press) => void;
};

/** The age of a wait as a short word; empty without one */
export const ageOf = (item: Pick<PhoneItem, 'age'>): string =>
  item.age === null ? '' : shortAge(item.age);

/** The card's one action: a link out, a page of the desk, or the note that the step needs the Mac */
const ActionButton = ({
  action,
  onPage,
  onReady,
  prButton,
  onPress
}: {
  action: PhoneAction;
} & Actions) => {
  if (action.kind === 'ready')
    return (
      <span className="flex min-w-0 flex-col items-start gap-1">
        <Button
          size="sm"
          disabled={action.disabled || !onReady}
          onClick={() => onReady?.(action.ticket)}
          data-action="ready"
        >
          {action.label}
        </Button>
        {action.note === null ? null : action.disabled ? (
          <span
            className="text-xs wrap-anywhere text-muted-foreground"
            role="status"
            data-note
          >
            {action.note}
          </span>
        ) : (
          // On an enabled button the note is a refusal, as the Not ready deck shows one
          <span
            className="text-xs wrap-anywhere text-bad-text"
            role="alert"
            data-note
          >
            {action.note}
          </span>
        )}
      </span>
    );
  if (action.kind === 'rerun' || action.kind === 'merge') {
    const b = prButton(action);
    return (
      <>
        <Button
          size="sm"
          disabled={b.disabled}
          title={b.title}
          onClick={() => onPress(b.press)}
        >
          {b.label}
        </Button>
        {b.note ? (
          <span className="min-w-0 truncate text-xs text-destructive" data-note>
            {b.note}
          </span>
        ) : null}
      </>
    );
  }
  if (action.kind === 'mac')
    return (
      <span
        className="flex items-center gap-1.5 text-xs text-muted-foreground"
        data-mac
      >
        <Laptop className="size-3.5" aria-hidden="true" />
        Needs your Mac
      </span>
    );
  if (action.kind === 'page')
    return (
      <Button size="sm" onClick={() => onPage(action.page)}>
        {action.label}
      </Button>
    );
  return (
    <Button size="sm" asChild>
      <a
        href={action.href}
        target="_blank"
        rel="noopener noreferrer"
        data-action={action.kind}
      >
        {action.label}
        <ExternalLink data-icon="inline-end" />
      </a>
    </Button>
  );
};

/** One waiting item: what it is, why it waits, how long, the next action and Ask */
export const PhoneCard = ({
  item,
  onPage,
  onReady,
  prButton,
  onPress
}: { item: PhoneItem } & Actions) => (
  <Card
    className="min-w-0 gap-2 px-4 py-3"
    data-testid="phone-item"
    data-group={item.group}
    data-state={item.state}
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
    <div className="flex min-w-0 items-center gap-2 pt-1">
      <ActionButton
        action={item.action}
        onPage={onPage}
        onReady={onReady}
        prButton={prButton}
        onPress={onPress}
      />
      <Button
        className="ml-auto"
        variant="outline"
        size="sm"
        onClick={() => onPage('chat')}
      >
        <MessageCircle data-icon="inline-start" />
        Ask
      </Button>
    </div>
  </Card>
);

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
  onPage,
  onReady,
  prButton,
  onPress
}: {
  waiting: PhoneWaiting;
  /** The queue has been read */
  loaded: boolean;
} & Actions) => (
  <div className="flex min-w-0 flex-col gap-4" data-testid="waiting-page">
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
          {g.items.map((item) => (
            <PhoneCard
              key={item.key}
              item={item}
              onPage={onPage}
              onReady={onReady}
              prButton={prButton}
              onPress={onPress}
            />
          ))}
        </section>
      ))
    )}
    <AgentLine agent={waiting.agent} />
  </div>
);
