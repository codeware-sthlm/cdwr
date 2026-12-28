import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import { cn } from '@codeware/shared/util/ui';
import { PanelRightClose, PanelRightOpen, Pin, Plus } from 'lucide-react';
import { useState } from 'react';

import { type ChatThread, isClosed, threadLabels } from '../chat';
import type { AskItem } from '../chat-pins';
import type { ChatModel } from '../chat-store';
import { dayTime, seenAgo } from '../format';
import { filterThreads } from '../view/chat';

import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton
} from './ai-elements/conversation';
import { ClosedNote, Composer, type Prefill } from './chat-composer';
import {
  LabelEditor,
  SearchHits,
  ThreadFilters,
  useChatFilter,
  useDebouncedSearch
} from './chat-labels';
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
  onSelect,
  onSearch
}: {
  chat: ChatModel;
  now: Date;
  onSelect: (id: string | null) => void;
  onSearch: (query: string) => Promise<void>;
}) => {
  const [filter, setFilter] = useChatFilter();
  const [text, setText] = useState('');
  useDebouncedSearch(text, onSearch, chat.available);
  const shown =
    chat.threads === null ? null : filterThreads(chat.threads, filter, text);
  return (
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
      {chat.threads === null || chat.threads.length === 0 ? null : (
        <ThreadFilters
          threads={chat.threads}
          filter={filter}
          onFilter={setFilter}
          text={text}
          onText={setText}
        />
      )}
      <Card className="min-h-0 flex-1 gap-0 overflow-y-auto p-1 ring-border">
        {shown === null ? (
          <Loading />
        ) : chat.threads?.length === 0 ? (
          <Nothing title="No threads yet" />
        ) : shown.length === 0 ? (
          <Nothing title="No thread matches" />
        ) : (
          <ul className="flex flex-col gap-0.5">
            {shown.map((t) => (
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
        {chat.available ? (
          <SearchHits chat={chat} text={text} onSelect={onSelect} />
        ) : null}
      </Card>
    </aside>
  );
};

/** The item the thread was asked about, kept at its top */
const PinnedItem = ({ item }: { item: AskItem }) => (
  <div
    className="flex min-w-0 shrink-0 flex-col gap-0.5 border-b bg-muted/40 px-4 py-2"
    data-testid="chat-pin"
  >
    <div className="flex min-w-0 items-center gap-2">
      <Pin
        className="size-3.5 flex-none text-muted-foreground"
        aria-hidden="true"
      />
      <span className="flex-none font-mono text-xs font-semibold">
        {item.id}
      </span>
      <span className="min-w-0 truncate text-xs font-semibold">
        {item.title}
      </span>
    </div>
    <p className="text-xs wrap-anywhere text-muted-foreground">
      <span className="font-medium text-foreground">{item.kind}</span>
      {item.why ? ` · ${item.why}` : ''}
    </p>
  </div>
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
  onClose,
  onReopen,
  onLabel,
  actions,
  prefill,
  onPrefilled
}: {
  prefill: Prefill | null;
  onPrefilled: () => void;
  chat: ChatModel;
  now: Date;
  listOpen: boolean;
  onToggleList: () => void;
  onSelect: (id: string | null) => void;
  onSend: (text: string) => Promise<boolean>;
  onClose: () => void;
  onReopen: () => void;
  onLabel: (labels: readonly string[]) => Promise<boolean>;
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
              {chat.source === null ? null : (
                <a
                  href={chat.source.href}
                  data-chat-source
                  className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  {...(chat.source.href.startsWith('#')
                    ? {}
                    : { target: '_blank', rel: 'noreferrer' })}
                >
                  {chat.source.label}
                </a>
              )}
              {chat.closed ? null : (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={chat.busy}
                  data-close-thread
                  onClick={onClose}
                >
                  Close thread
                </Button>
              )}
            </div>
          )}
          {selected === null ? null : (
            <LabelEditor
              key={selected.id}
              thread={selected}
              threads={chat.threads ?? []}
              busy={chat.busy}
              onLabel={onLabel}
            />
          )}
          {chat.actionNote === null ? null : (
            <p role="alert" className="text-xs text-bad-text" data-action-note>
              {chat.actionNote}
            </p>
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
      {/* Below xl the page scrolls and the message box sticks above the tab bar; a clip, not hidden,
          keeps it sticking. The bar's room under the page is 16px more than the bar, taken back here */}
      <Card className="min-w-0 gap-0 overflow-clip py-0 ring-border max-md:-mb-4 xl:min-h-0 xl:flex-1 xl:overflow-hidden">
        {chat.pin === null ? null : <PinnedItem item={chat.pin} />}
        <Thread chat={chat} now={now} actions={actions} />
        {chat.closed ? (
          <ClosedNote
            busy={chat.busy}
            onNew={() => onSelect(null)}
            onReopen={onReopen}
          />
        ) : (
          <Composer
            key={chat.selectedId ?? 'new'}
            empty={chat.items.length === 0}
            canPost={chat.canPost}
            sending={chat.sending}
            note={chat.sendNote}
            prefill={prefill}
            onPrefilled={onPrefilled}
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
  onApply,
  onPress,
  onDismiss,
  onClose,
  onReopen,
  onLabel,
  onSearch,
  prefill = null,
  onPrefilled = () => undefined
}: {
  /** Text another page asked the message box to start with */
  prefill?: Prefill | null;
  /** The box has taken the prefill, which is not to be applied again */
  onPrefilled?: () => void;
  chat: ChatModel;
  now: Date;
  /** Shows a thread; null opens a new one */
  onSelect: (id: string | null) => void;
  /** Posts a message; true when it went through */
  onSend: (text: string) => Promise<boolean>;
  /** Closes or reopens the thread on show */
  onClose: () => void;
  onReopen: () => void;
  /** Sets the whole label list of the thread on show; true when it was taken */
  onLabel: (labels: readonly string[]) => Promise<boolean>;
  /** Searches the messages; stable, as the box debounces on it */
  onSearch: (query: string) => Promise<void>;
} & Omit<ChatCardActions, 'onSuggest'>) => {
  // Open on a wide screen, hidden on a phone
  const [listOpen, setListOpen] = useState<boolean>(
    () => window.matchMedia(WIDE).matches
  );
  const actions: ChatCardActions = {
    onFile,
    onApply,
    onPress,
    onDismiss,
    // Nothing is applied until pressed; a label the thread carries is not sent twice
    onSuggest: (labels) =>
      void onLabel([
        ...(chat.selected === null ? [] : threadLabels(chat.selected)),
        ...labels
      ])
  };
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
          onClose={onClose}
          onReopen={onReopen}
          onLabel={onLabel}
          actions={actions}
          prefill={prefill}
          onPrefilled={onPrefilled}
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
        <ThreadList
          chat={chat}
          now={now}
          onSelect={onSelect}
          onSearch={onSearch}
        />
      ) : null}
    </PaneRow>
  );
};
