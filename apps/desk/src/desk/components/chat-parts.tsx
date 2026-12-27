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
import {
  ChevronRight,
  CloudCog,
  FilePlus,
  LoaderCircle,
  Pencil,
  X
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { SlugConfirm } from '../../tenants/confirm';
import { type ChatEventOf, type ChatItem, threadLabels } from '../chat';
import { CHAT_LABELS_MAX } from '../chat-limits';
import type { ChatModel } from '../chat-store';
import { checkProposal } from '../command-args';
import { hhmm, plural, span, usd } from '../format';
import {
  type ChatMessage,
  type ChatPart,
  OWNER_INITIALS,
  type ToolPart,
  type ToolsPart,
  type TurnState,
  chatMessages,
  draftState,
  proposalConfirm,
  stopText,
  suggestedLabels,
  toolsSummary,
  turnState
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
import { Sheet } from './sheet';
import { StatusBadge } from './status-badge';

/** What the cards can do; the page wires them to the chat's actions */
export type ChatCardActions = {
  onFile: (event: number) => void;
  onApply: (event: number) => void;
  onPress: (event: number) => void;
  onDismiss: (event: number) => void;
  /** Adds the labels to the thread on show */
  onSuggest: (labels: readonly string[]) => void;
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

/** One tool call as an accordion, open when it failed; `focus` scrolls it into view when it mounts */
const ToolCard = ({ tool, focus }: { tool: ToolPart; focus: boolean }) => {
  const ref = useRef<HTMLDivElement>(null);
  const mountFocus = useRef(focus);
  useEffect(() => {
    if (mountFocus.current) ref.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const input =
    tool.input === undefined
      ? tool.inputText
      : JSON.stringify(tool.input, null, 2);
  const { result } = tool;
  return (
    <div ref={ref}>
      <Tool defaultOpen={tool.result?.error === true} className="mb-0 bg-card">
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
    </div>
  );
};

/** The quiet line a run of tool calls collapses to; it opens the list of them */
const ToolsLine = ({
  part,
  onOpen
}: {
  part: ToolsPart;
  onOpen: (id: number, opener: HTMLElement) => void;
}) => {
  const { label, failed } = toolsSummary(part.tools);
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      data-tools-line
      onClick={(e) => onOpen(part.id, e.currentTarget)}
      className="flex min-h-11 w-full items-center gap-1 text-left text-xs text-muted-foreground hover:text-foreground"
    >
      <span className="min-w-0 wrap-anywhere">
        {label}
        {failed > 0 ? (
          <span className="text-bad-text"> · {failed} failed</span>
        ) : null}
      </span>
      <ChevronRight className="size-3.5 flex-none" aria-hidden="true" />
    </button>
  );
};

/** Whether the agent is working on the reply, or has gone quiet */
const TurnStatus = ({
  turn
}: {
  turn: Exclude<TurnState, { state: 'idle' }>;
}) => (
  <p
    role="status"
    data-turn-status
    className="flex items-center gap-1.5 text-xs text-muted-foreground"
  >
    {turn.state === 'working' ? (
      <>
        <LoaderCircle
          className="size-3.5 flex-none motion-safe:animate-spin"
          aria-hidden="true"
        />
        {`${turn.tool ?? 'Working'}…`}
      </>
    ) : turn.tool === null ? (
      `No reply for ${span(turn.minutes)}`
    ) : (
      `${turn.tool}, no news for ${span(turn.minutes)}`
    )}
  </p>
);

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

const EDIT_FIELD: Record<ChatEventOf<'ticket-edit'>['body']['field'], string> =
  {
    title: 'title',
    description: 'description',
    priority: 'priority',
    labels: 'labels'
  };

/** A value longer than this folds to a few lines, with a way to read it all */
const CLAMP_CHARS = 200;

/** One side of an edit, folded to three lines when long */
const EditValue = ({
  text,
  old
}: {
  text: string;
  /** The value before the edit, struck through and muted */
  old: boolean;
}) => {
  const [open, setOpen] = useState(false);
  const long = text.length > CLAMP_CHARS || text.split('\n').length > 4;
  const Tag = old ? 'del' : 'ins';
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      <Tag
        className={cn(
          'text-sm wrap-anywhere whitespace-pre-wrap no-underline',
          old ? 'text-muted-foreground line-through' : 'text-foreground',
          long && !open && 'line-clamp-3'
        )}
      >
        {text === '' ? '(empty)' : text}
      </Tag>
      {long ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Show less' : 'Show more'}
        </Button>
      ) : null}
    </div>
  );
};

/** A change to a ticket the agent proposes, as a before and after line; nothing changes until Apply */
const EditCard = ({
  event,
  chat,
  actions
}: {
  event: ChatEventOf<'ticket-edit'>;
  chat: ChatModel;
  actions: ChatCardActions;
}) => {
  // The apply command is kept under the same key as a draft's File, so its state reads the same
  const edit = draftState(event.id, chat.filed, chat.acts);
  const { ticket, field, before, after, why } = event.body;
  return (
    <div className="flex flex-col gap-1.5">
      <Card className="gap-3 px-4 py-3 ring-border" data-ticket-edit>
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Pencil className="size-3.5" aria-hidden="true" />
          <span className="font-mono">{ticket}</span>
          <span>· {EDIT_FIELD[field]}</span>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <EditValue text={before} old />
          <EditValue text={after} old={false} />
        </div>
        {why === null ? null : (
          <p className="text-xs wrap-anywhere text-muted-foreground">{why}</p>
        )}
        {edit.state === 'filed' ? (
          <p className="text-xs font-medium text-ok-text">Applied</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={edit.state === 'pending'}
              onClick={() => actions.onApply(event.id)}
            >
              {edit.state === 'pending' ? 'Applying…' : 'Apply'}
            </Button>
            {edit.state === 'refused' ? (
              <p role="alert" className="text-xs text-bad-text">
                {edit.note}
              </p>
            ) : null}
          </div>
        )}
      </Card>
      {edit.state === 'filed' ? null : (
        <p className="text-xs text-muted-foreground">
          Nothing changes until you press Apply.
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
  const [asking, setAsking] = useState(false);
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
  const production = proposalConfirm(check);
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
      {production === null ? null : (
        <span className="self-start" data-production>
          <StatusBadge tone="warn">Production</StatusBadge>
        </span>
      )}
      <ConfirmationTitle className="text-sm font-semibold text-foreground">
        {why ?? 'The agent proposes a command'}
      </ConfirmationTitle>
      <ConfirmationRequest>
        <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap">
          {command}
        </pre>
        {production !== null && asking && !sending ? (
          <SlugConfirm
            className="flex flex-wrap items-center gap-2"
            id={`confirm-${event.id}`}
            slug={production.slug}
            text={production.text}
            onConfirm={() => {
              setAsking(false);
              actions.onPress(event.id);
            }}
            onCancel={() => setAsking(false)}
          />
        ) : null}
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
          onClick={() =>
            production === null ? actions.onPress(event.id) : setAsking(true)
          }
        >
          {sending ? 'Sending…' : production === null ? 'Send' : 'Send…'}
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

/** Labels the agent suggests, one chip each; pressing one adds it to the thread, and Ignore hides the card on this device */
const SuggestionCard = ({
  event,
  chat,
  actions
}: {
  event: ChatEventOf<'label-suggestion'>;
  chat: ChatModel;
  actions: ChatCardActions;
}) => {
  const current = chat.selected === null ? [] : threadLabels(chat.selected);
  const offered = suggestedLabels(event.body.labels, current);
  // A thread at the label limit can take none of them
  if (
    chat.dismissed.has(event.id) ||
    offered.length === 0 ||
    current.length >= CHAT_LABELS_MAX
  )
    return null;
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-1.5"
      data-label-suggestion
    >
      <span className="text-xs text-muted-foreground">Suggested labels</span>
      {offered.map((label) => (
        <Button
          key={label}
          type="button"
          size="xs"
          variant="outline"
          disabled={chat.busy}
          onClick={() => actions.onSuggest([label])}
        >
          {label}
        </Button>
      ))}
      <Button
        type="button"
        size="xs"
        variant="ghost"
        onClick={() => actions.onDismiss(event.id)}
      >
        Ignore
      </Button>
    </div>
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
  actions,
  onOpenTools
}: {
  part: ChatPart;
  chat: ChatModel;
  actions: ChatCardActions;
  onOpenTools: (id: number, opener: HTMLElement) => void;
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
    case 'tools':
      return <ToolsLine part={part} onOpen={onOpenTools} />;
    case 'draft':
      return <DraftCard event={part.event} chat={chat} actions={actions} />;
    case 'edit':
      return <EditCard event={part.event} chat={chat} actions={actions} />;
    case 'command':
      return <CommandCard event={part.event} chat={chat} actions={actions} />;
    case 'suggestion':
      return (
        <SuggestionCard event={part.event} chat={chat} actions={actions} />
      );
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
  part.kind === 'draft' ||
  part.kind === 'edit' ||
  part.kind === 'command' ||
  part.kind === 'suggestion' ||
  part.kind === 'end'
    ? `${part.kind}-${part.event.id}`
    : part.kind === 'unreadable'
      ? `unreadable-${part.event.id}`
      : `${part.kind}-${part.id}`;

/** An agent row: avatar, name and time over its content */
const AgentRow = ({ at, children }: { at: string; children: ReactNode }) => (
  <Message from="assistant" className="max-w-full gap-2">
    <MessageHead
      name="Agent"
      at={at}
      avatar={
        <Avatar className="size-6">
          <AvatarFallback className="bg-primary/15 text-primary">
            <CloudCog className="size-3.5" aria-hidden="true" />
          </AvatarFallback>
        </Avatar>
      }
    />
    {children}
  </Message>
);

const Turn = ({
  message,
  chat,
  actions,
  status,
  onOpenTools
}: {
  message: ChatMessage;
  chat: ChatModel;
  actions: ChatCardActions;
  /** What the agent is doing, on the reply it is writing */
  status: Exclude<TurnState, { state: 'idle' }> | null;
  onOpenTools: (id: number, opener: HTMLElement) => void;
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
    <AgentRow at={message.at}>
      {message.parts.map((part) => (
        <Part
          key={partKey(part)}
          part={part}
          chat={chat}
          actions={actions}
          onOpenTools={onOpenTools}
        />
      ))}
      {status === null ? null : <TurnStatus turn={status} />}
    </AgentRow>
  );

/** The messages of the thread on show; a run of tool calls opens in a sheet */
export const ChatMessages = ({
  items,
  chat,
  actions,
  now
}: {
  items: readonly ChatItem[];
  chat: ChatModel;
  actions: ChatCardActions;
  now: Date;
}) => {
  const messages = chatMessages(items);
  const turn = turnState(items, chat.closed, now.getTime());
  const status = turn.state === 'idle' ? null : turn;
  // Only the group's id is kept: the group is read from the live messages, so it grows with the turn.
  // It stays through the close animation and clears once closed
  const [shown, setShown] = useState<{ id: number; open: boolean } | null>(
    null
  );
  const opener = useRef<HTMLElement | null>(null);
  const group =
    shown === null
      ? null
      : (messages
          .flatMap((m) => (m.from === 'agent' ? m.parts : []))
          .find(
            (p): p is ToolsPart => p.kind === 'tools' && p.id === shown.id
          ) ?? null);
  const first = group?.tools.find((t) => t.result?.error === true);
  const last = messages.at(-1);
  return (
    <TooltipProvider>
      {messages.map((message) => (
        <Turn
          key={`${message.from}-${message.id}`}
          message={message}
          chat={chat}
          actions={actions}
          status={message === last ? status : null}
          onOpenTools={(id, el) => {
            opener.current = el;
            setShown({ id, open: true });
          }}
        />
      ))}
      {last?.from === 'user' && status !== null ? (
        <AgentRow at="">
          <TurnStatus turn={status} />
        </AgentRow>
      ) : null}
      <Sheet
        open={shown?.open === true && group !== null}
        title="Tool calls"
        sub={group === null ? '' : toolsSummary(group.tools).label}
        focus
        onClose={() =>
          setShown((s) => (s === null ? s : { ...s, open: false }))
        }
        onClosed={() => {
          setShown(null);
          if (opener.current?.isConnected === true) opener.current.focus();
        }}
      >
        {group?.tools.map((tool) => (
          <ToolCard key={tool.id} tool={tool} focus={tool === first} />
        ))}
      </Sheet>
    </TooltipProvider>
  );
};
