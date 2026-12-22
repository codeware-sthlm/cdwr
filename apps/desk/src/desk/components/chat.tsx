import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { cn } from '@codeware/shared/util/ui';
import { PanelRightClose, PanelRightOpen, Plus } from 'lucide-react';
import { useState } from 'react';

import { type ChatThread, isClosed } from '../chat';
import type { ChatModel } from '../chat-store';
import { dayTime, seenAgo } from '../format';

import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton
} from './ai-elements/conversation';
import { ClosedNote, Composer } from './chat-composer';
import { ChatMessages } from './chat-parts';
import type { ChatCardActions } from './chat-parts';
import { PaneRow } from './detail-pane';
import { useMedia } from './sheet';
import { Loading, Nothing } from './states';
import { StatusBadge } from './status-badge';

/** The desk's wide layout, where the page holds its own height and the conversation scrolls inside it */
const WIDE = '(min-width: 1280px)';

const ThreadBadge = ({ thread }: { thread: ChatThread }) => (
  <StatusBadge tone={isClosed(thread) ? 'muted' : 'info'}>
    {isClosed(thread) ? 'closed' : 'open'}
  </StatusBadge>
);

const ThreadRow = ({
  thread,
  selected,
  now,
  onSelect
}: {
  thread: ChatThread;
  selected: boolean;
  now: Date;
  /** Without one the row only informs, as when the desk cannot read threads */
  onSelect: ((id: string) => void) | null;
}) => (
  <li>
    <button
      type="button"
      data-thread={thread.id}
      aria-current={selected ? 'true' : undefined}
      disabled={onSelect === null}
      onClick={() => onSelect?.(thread.id)}
      className={cn(
        'flex w-full min-w-0 flex-col gap-1 rounded-md px-3 py-2 text-left hover:bg-muted/50',
        selected && 'bg-muted'
      )}
    >
      <span className="truncate text-sm font-semibold">{thread.title}</span>
      <span className="flex items-center gap-2">
        <ThreadBadge thread={thread} />
        <span className="text-xs text-muted-foreground">
          {seenAgo(thread.updated_at, now)}
        </span>
      </span>
    </button>
  </li>
);

const ThreadList = ({
  chat,
  now,
  onSelect
}: {
  chat: ChatModel;
  now: Date;
  onSelect: (id: string | null) => void;
}) => (
  <aside
    aria-label="Threads"
    className="flex w-full min-w-0 flex-col gap-3 xl:min-h-0 xl:w-80 xl:flex-none"
  >
    {chat.available ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full"
        data-new-thread
        onClick={() => onSelect(null)}
      >
        <Plus />
        New thread
      </Button>
    ) : null}
    <Card className="min-h-0 flex-1 gap-0 overflow-y-auto p-1 ring-border">
      {chat.threads === null ? (
        <Loading />
      ) : chat.threads.length === 0 ? (
        <Nothing title="No threads yet" />
      ) : (
        <ul className="flex flex-col gap-0.5">
          {chat.threads.map((t) => (
            <ThreadRow
              key={t.id}
              thread={t}
              now={now}
              selected={t.id === chat.selectedId}
              onSelect={chat.available ? onSelect : null}
            />
          ))}
        </ul>
      )}
    </Card>
  </aside>
);

const Thread = ({
  chat,
  now,
  actions
}: {
  chat: ChatModel;
  now: Date;
  actions: ChatCardActions;
}) => {
  const wide = useMedia(WIDE);
  return (
    <Conversation className="xl:min-h-0" initial={wide ? 'instant' : false}>
      <ConversationContent className="gap-6 p-4">
        {chat.items.length > 0 ? (
          <ChatMessages
            items={chat.items}
            chat={chat}
            actions={actions}
            now={now}
          />
        ) : chat.loading ? (
          <Loading className="px-0" />
        ) : (
          <ConversationEmptyState
            title={chat.selectedId === null ? 'New thread' : 'No messages'}
            description="Ask about the queue, a ticket, a Sentry issue or an idea."
          />
        )}
        {chat.readError === null ? null : (
          <p role="alert" className="text-xs text-bad-text">
            {chat.readError}
          </p>
        )}
      </ConversationContent>
      <ConversationScrollButton />
    </Conversation>
  );
};

const ChatPanel = ({
  chat,
  now,
  listOpen,
  onToggleList,
  onSelect,
  onSend,
  actions
}: {
  chat: ChatModel;
  now: Date;
  listOpen: boolean;
  onToggleList: () => void;
  onSelect: (id: string | null) => void;
  onSend: (text: string) => Promise<boolean>;
  actions: ChatCardActions;
}) => {
  const { selected } = chat;
  return (
    <section
      aria-label={`Thread ${selected?.title ?? 'new'}`}
      // The code blocks of the AI Elements pick their dark theme from this
      data-theme="dark"
      className="flex min-w-0 flex-1 flex-col gap-3 xl:min-h-0 xl:overflow-hidden"
    >
      <div className="flex min-w-0 items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="text-base leading-snug font-semibold wrap-anywhere">
            {selected?.title ?? 'New thread'}
          </h2>
          {selected === null ? null : (
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <ThreadBadge thread={selected} />
              <span className="text-xs text-muted-foreground">
                started{' '}
                {dayTime(Date.parse(selected.created_at), now.getTime())}
              </span>
            </div>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={listOpen ? 'Hide threads' : 'Show threads'}
          aria-expanded={listOpen}
          data-threads-toggle
          onClick={onToggleList}
        >
          {listOpen ? <PanelRightClose /> : <PanelRightOpen />}
        </Button>
      </div>
      <Card className="min-w-0 gap-0 overflow-hidden py-0 ring-border xl:min-h-0 xl:flex-1">
        <Thread chat={chat} now={now} actions={actions} />
        {chat.closed ? (
          <ClosedNote onNew={() => onSelect(null)} />
        ) : (
          <Composer
            key={chat.selectedId ?? 'new'}
            empty={chat.items.length === 0}
            canPost={chat.canPost}
            sending={chat.sending}
            note={chat.sendNote}
            onSend={onSend}
          />
        )}
      </Card>
    </section>
  );
};

/** The Chat page: the conversation, with the thread list in a panel beside it (under it on a phone) */
export const ChatPage = ({
  chat,
  now,
  onSelect,
  onSend,
  onFile,
  onPress,
  onDismiss
}: {
  chat: ChatModel;
  now: Date;
  /** Shows a thread; null opens a new one */
  onSelect: (id: string | null) => void;
  /** Posts a message; true when it went through */
  onSend: (text: string) => Promise<boolean>;
} & ChatCardActions) => {
  // Open on a wide screen, hidden on a phone
  const [listOpen, setListOpen] = useState<boolean>(
    () => window.matchMedia(WIDE).matches
  );
  const actions: ChatCardActions = { onFile, onPress, onDismiss };
  return (
    <PaneRow className="max-xl:flex-col">
      {chat.available ? (
        <ChatPanel
          chat={chat}
          now={now}
          listOpen={listOpen}
          onToggleList={() => setListOpen((open) => !open)}
          onSelect={onSelect}
          onSend={onSend}
          actions={actions}
        />
      ) : (
        <Card className="min-w-0 flex-1 gap-0 overflow-hidden py-0 ring-border">
          <Nothing title="Chat is not available">
            Reading and posting messages need the control token. The threads are
            listed beside this note.
          </Nothing>
        </Card>
      )}
      {listOpen || !chat.available ? (
        <ThreadList chat={chat} now={now} onSelect={onSelect} />
      ) : null}
    </PaneRow>
  );
};
