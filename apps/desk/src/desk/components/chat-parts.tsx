import {
  Avatar,
  AvatarFallback
} from '@codeware/shared/ui/shadcn/components/avatar';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@codeware/shared/ui/shadcn/components/tooltip';
import { cn } from '@codeware/shared/util/ui';
import { CloudCog, FilePlus, X } from 'lucide-react';
import type { ReactNode } from 'react';

import type { ChatEventOf, ChatItem } from '../chat';
import type { ChatModel } from '../chat-store';
import { checkProposal } from '../command-args';
import { hhmm, plural, usd } from '../format';
import {
  type ChatMessage,
  type ChatPart,
  OWNER_INITIALS,
  type ToolPart,
  chatMessages,
  draftState,
  stopText
} from '../view/chat';

import {
  Confirmation,
  ConfirmationAccepted,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRequest,
  ConfirmationTitle
} from './ai-elements/confirmation';
import {
  Message,
  MessageContent,
  MessageResponse
} from './ai-elements/message';
import { Tool, ToolContent, ToolHeader, ToolOutput } from './ai-elements/tool';

/** What the cards can do; the page wires them to the chat's actions */
export type ChatCardActions = {
  onFile: (event: number) => void;
  onPress: (event: number) => void;
  onDismiss: (event: number) => void;
};

const fullDate = (at: string): string => {
  const t = Date.parse(at);
  return Number.isNaN(t)
    ? ''
    : new Date(t).toLocaleString([], {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      });
};

/** The time of a message, which shows its date when pointed at */
const MessageTime = ({ at }: { at: string }) => {
  const t = Date.parse(at);
  if (Number.isNaN(t)) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <time dateTime={at} className="text-muted-foreground">
          {hhmm(t)}
        </time>
      </TooltipTrigger>
      <TooltipContent>{fullDate(at)}</TooltipContent>
    </Tooltip>
  );
};

// The avatar sits in the header row, so the message below takes the full width
const MessageHead = ({
  name,
  at,
  avatar,
  className
}: {
  name: string;
  at: string;
  avatar: ReactNode;
  className?: string;
}) => (
  <div className={cn('flex items-center gap-2 text-xs', className)}>
    {avatar}
    <span className="font-medium">{name}</span>
    <MessageTime at={at} />
  </div>
);

const Pre = ({ children }: { children: ReactNode }) => (
  <pre className="overflow-x-auto rounded-md bg-muted/50 px-3 py-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
    {children}
  </pre>
);

const ToolCard = ({ tool }: { tool: ToolPart }) => {
  const input =
    tool.input === undefined
      ? tool.inputText
      : JSON.stringify(tool.input, null, 2);
  const { result } = tool;
  return (
    <Tool defaultOpen={result?.error === true} className="mb-0 bg-card">
      <ToolHeader
        type={`tool-${tool.name}`}
        title={tool.name}
        state={
          result === null
            ? 'input-available'
            : result.error
              ? 'output-error'
              : 'output-available'
        }
      />
      <ToolContent className="space-y-3 p-3">
        {input === undefined || input === '' ? null : (
          <div className="space-y-1.5">
            <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Parameters
            </h4>
            <Pre>{input}</Pre>
          </div>
        )}
        {result === null ? null : (
          <ToolOutput
            output={result.error ? undefined : <Pre>{result.text}</Pre>}
            errorText={result.error ? result.text : undefined}
          />
        )}
      </ToolContent>
    </Tool>
  );
};

const DraftCard = ({
  event,
  chat,
  actions
}: {
  event: ChatEventOf<'ticket-draft'>;
  chat: ChatModel;
  actions: ChatCardActions;
}) => {
  const draft = draftState(event.id, chat.filed, chat.acts);
  return (
    <div className="flex flex-col gap-1.5">
      <Card className="gap-3 px-4 py-3 ring-border" data-ticket-draft>
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <FilePlus className="size-3.5" aria-hidden="true" />
          Ticket draft
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-sm leading-snug font-semibold wrap-anywhere">
            {event.body.title}
          </h3>
          <div className="text-sm text-muted-foreground">
            <MessageResponse>{event.body.description}</MessageResponse>
          </div>
        </div>
        {event.body.ready ? (
          <p className="text-xs text-muted-foreground">
            {draft.state === 'filed'
              ? 'Filed with agent:ready'
              : 'Files with agent:ready'}
          </p>
        ) : null}
        {draft.state === 'filed' ? (
          <p className="text-xs font-medium text-ok-text">Ticket filed</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={draft.state === 'pending'}
              onClick={() => actions.onFile(event.id)}
            >
              {draft.state === 'pending' ? 'Filing…' : 'File ticket'}
            </Button>
            {draft.state === 'refused' ? (
              <p role="alert" className="text-xs text-bad-text">
                {draft.note}
              </p>
            ) : null}
          </div>
        )}
      </Card>
      {draft.state === 'filed' ? null : (
        <p className="text-xs text-muted-foreground">
          Nothing is filed until you press File.
        </p>
      )}
    </div>
  );
};

const CommandCard = ({
  event,
  chat,
  actions
}: {
  event: ChatEventOf<'command-proposal'>;
  chat: ChatModel;
  actions: ChatCardActions;
}) => {
  const { kind, args, why } = event.body;
  const command = `${kind} ${JSON.stringify(args) ?? ''}`.trim();
  if (chat.dismissed.has(event.id))
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <X className="size-3.5 flex-none" aria-hidden="true" />
        <span className="min-w-0 font-mono wrap-anywhere">
          Dismissed: {command}
        </span>
      </p>
    );
  const proposal = chat.proposals.get(event.id) ?? { state: 'open' };
  const check = checkProposal(kind, args);
  const sending = proposal.state === 'sending';
  const sent = proposal.state === 'pending' || proposal.state === 'applied';
  return (
    <Confirmation
      state={sent ? 'output-available' : 'approval-requested'}
      approval={
        sent
          ? { id: String(event.id), approved: true }
          : { id: String(event.id) }
      }
      className="bg-card ring-1 ring-border"
      data-command-card
    >
      <ConfirmationTitle className="text-sm font-semibold text-foreground">
        {why ?? 'The agent proposes a command'}
      </ConfirmationTitle>
      <ConfirmationRequest>
        <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap">
          {command}
        </pre>
        {check.ok ? null : (
          <p role="alert" className="text-xs text-bad-text">
            {check.reason}
          </p>
        )}
        {proposal.state === 'refused' ? (
          <p role="alert" className="text-xs text-bad-text">
            {proposal.note}
          </p>
        ) : null}
        {proposal.state === 'stale' ? (
          <p className="text-xs text-muted-foreground">
            Over a day old — use the command's own page
          </p>
        ) : null}
      </ConfirmationRequest>
      <ConfirmationAccepted>
        <p className="text-xs text-muted-foreground">
          {proposal.state === 'applied'
            ? (proposal.note ?? 'Sent and applied.')
            : proposal.state === 'pending'
              ? 'Sent, the scheduler applies it next'
              : null}
        </p>
      </ConfirmationAccepted>
      <ConfirmationActions className="self-start">
        <ConfirmationAction
          disabled={!check.ok || sending || proposal.state === 'stale'}
          onClick={() => actions.onPress(event.id)}
        >
          {sending ? 'Sending…' : 'Send'}
        </ConfirmationAction>
        <ConfirmationAction
          variant="outline"
          disabled={sending}
          onClick={() => actions.onDismiss(event.id)}
        >
          Dismiss
        </ConfirmationAction>
      </ConfirmationActions>
    </Confirmation>
  );
};

const TurnEnd = ({ event }: { event: ChatEventOf<'turn-end'> }) => {
  const { cost, turns, error } = event.body;
  const facts = [
    cost === undefined ? null : usd(cost, 2),
    turns === undefined ? null : plural(turns, 'turn', 'turns')
  ].filter((f) => f !== null);
  const stop = stopText(error);
  if (facts.length === 0 && stop === null) return null;
  return (
    <p className="text-xs text-muted-foreground" data-turn-end>
      {facts.join(' · ')}
      {facts.length > 0 && stop !== null ? ' · ' : null}
      {stop === null ? null : <span className="text-warn-text">{stop}</span>}
    </p>
  );
};

const Part = ({
  part,
  chat,
  actions
}: {
  part: ChatPart;
  chat: ChatModel;
  actions: ChatCardActions;
}) => {
  switch (part.kind) {
    case 'text':
      return (
        <>
          <MessageContent>
            <MessageResponse>{part.text}</MessageResponse>
          </MessageContent>
          {part.note === undefined ? null : (
            <p className="text-xs text-muted-foreground">{part.note}</p>
          )}
        </>
      );
    case 'tool':
      return <ToolCard tool={part} />;
    case 'draft':
      return <DraftCard event={part.event} chat={chat} actions={actions} />;
    case 'command':
      return <CommandCard event={part.event} chat={chat} actions={actions} />;
    case 'end':
      return <TurnEnd event={part.event} />;
    case 'unreadable':
      return (
        <p className="text-xs text-muted-foreground" data-unreadable>
          An event the desk cannot read (#{part.event.id}).
        </p>
      );
  }
};

const partKey = (part: ChatPart): string =>
  part.kind === 'draft' || part.kind === 'command' || part.kind === 'end'
    ? `${part.kind}-${part.event.id}`
    : part.kind === 'unreadable'
      ? `unreadable-${part.event.id}`
      : `${part.kind}-${part.id}`;

const Turn = ({
  message,
  chat,
  actions
}: {
  message: ChatMessage;
  chat: ChatModel;
  actions: ChatCardActions;
}) =>
  message.from === 'user' ? (
    <Message from="user" className="gap-1">
      <MessageHead
        name="You"
        at={message.at}
        className="flex-row-reverse self-end"
        avatar={
          <Avatar className="size-6">
            <AvatarFallback className="bg-secondary text-xs font-medium text-secondary-foreground">
              {OWNER_INITIALS}
            </AvatarFallback>
          </Avatar>
        }
      />
      <MessageContent className="wrap-anywhere whitespace-pre-wrap">
        {message.text}
      </MessageContent>
    </Message>
  ) : (
    <Message from="assistant" className="max-w-full gap-2">
      <MessageHead
        name="Agent"
        at={message.at}
        avatar={
          <Avatar className="size-6">
            <AvatarFallback className="bg-primary/15 text-primary">
              <CloudCog className="size-3.5" aria-hidden="true" />
            </AvatarFallback>
          </Avatar>
        }
      />
      {message.parts.map((part) => (
        <Part key={partKey(part)} part={part} chat={chat} actions={actions} />
      ))}
    </Message>
  );

/** The messages of the thread on show */
export const ChatMessages = ({
  items,
  chat,
  actions
}: {
  items: readonly ChatItem[];
  chat: ChatModel;
  actions: ChatCardActions;
}) => (
  <TooltipProvider>
    {chatMessages(items).map((message) => (
      <Turn
        key={`${message.from}-${message.id}`}
        message={message}
        chat={chat}
        actions={actions}
      />
    ))}
  </TooltipProvider>
);
