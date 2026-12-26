import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Input } from '@codeware/shared/ui/shadcn/components/input';
import {
  ToggleGroup,
  ToggleGroupItem
} from '@codeware/shared/ui/shadcn/components/toggle-group';
import { X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  useSyncExternalStore
} from 'react';
import { z } from 'zod';

import { type ChatThread, threadLabels } from '../chat';
import { CHAT_SEARCH_MAX, CHAT_SEARCH_MIN } from '../chat-limits';
import type { ChatModel } from '../chat-store';
import { type ThreadFilter, usedLabels } from '../view/chat';

import { Loading } from './states';

// What the viewer filtered the thread list by, kept on this device in localStorage (and for this visit only when storage refuses)

const FILTER_KEY = 'aq-chat-filter';
const NO_FILTER: ThreadFilter = { status: 'all', labels: [] };

const filterSchema = z.object({
  status: z.enum(['open', 'closed', 'all']),
  labels: z.array(z.string())
});

const listeners = new Set<() => void>();
let kept: string | null = null;

const readFilter = (): string | null => {
  try {
    return localStorage.getItem(FILTER_KEY) ?? kept;
  } catch {
    return kept;
  }
};

const writeFilter = (filter: ThreadFilter): void => {
  const json = JSON.stringify(filter);
  try {
    localStorage.setItem(FILTER_KEY, json);
    kept = null;
  } catch {
    // Kept for this visit only
    kept = json;
  }
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  // Another tab of the desk changed it
  const onStorage = (e: StorageEvent) => {
    if (e.key === FILTER_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
};

const parseFilter = (raw: string | null): ThreadFilter => {
  if (raw === null) return NO_FILTER;
  try {
    const parsed = filterSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : NO_FILTER;
  } catch {
    return NO_FILTER;
  }
};

/** The thread list's filter and the way to change it */
export const useChatFilter = (): readonly [
  ThreadFilter,
  (next: ThreadFilter) => void
] => {
  const raw = useSyncExternalStore(subscribe, readFilter, () => null);
  const filter = useMemo(() => parseFilter(raw), [raw]);
  const set = useCallback((next: ThreadFilter) => writeFilter(next), []);
  return [filter, set];
};

const STATUSES = [
  ['open', 'Open'],
  ['closed', 'Closed'],
  ['all', 'All']
] as const;

/** Above the thread list: Open, Closed or All, the labels in use (any of the chosen ones), and a box that searches titles and, from 2 characters, messages */
export const ThreadFilters = ({
  threads,
  filter,
  onFilter,
  text,
  onText
}: {
  threads: readonly ChatThread[];
  filter: ThreadFilter;
  onFilter: (next: ThreadFilter) => void;
  text: string;
  onText: (text: string) => void;
}) => {
  // A saved label no loaded thread has any more keeps its chip, so it can be turned off
  const labels = [
    ...new Set([...usedLabels(threads), ...filter.labels])
  ].sort();
  return (
    <div className="flex min-w-0 flex-col gap-2" data-thread-filters>
      <Input
        type="search"
        aria-label="Search threads"
        placeholder="Search threads and messages"
        maxLength={CHAT_SEARCH_MAX}
        value={text}
        onChange={(e) => onText(e.target.value)}
      />
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={0}
        aria-label="Show threads"
        value={filter.status}
        onValueChange={(v) => {
          // Pressing the active item again reports an empty value: keep the show
          const status = STATUSES.find(([s]) => s === v)?.[0];
          if (status) onFilter({ ...filter, status });
        }}
      >
        {STATUSES.map(([status, label]) => (
          <ToggleGroupItem key={status} value={status}>
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {labels.length === 0 ? null : (
        <div
          className="flex min-w-0 flex-wrap gap-1"
          role="group"
          aria-label="Labels"
        >
          {labels.map((label) => {
            const on = filter.labels.includes(label);
            return (
              <Button
                key={label}
                type="button"
                size="xs"
                variant={on ? 'secondary' : 'outline'}
                aria-pressed={on}
                data-label-filter={label}
                onClick={() =>
                  onFilter({
                    ...filter,
                    labels: on
                      ? filter.labels.filter((l) => l !== label)
                      : [...filter.labels, label]
                  })
                }
              >
                {label}
              </Button>
            );
          })}
        </div>
      )}
    </div>
  );
};

/** Debounces the box into a message search; under 2 characters it asks for the hits to clear */
export const useDebouncedSearch = (
  text: string,
  onSearch: (query: string) => Promise<void>,
  // The search runs again once a control token makes the chat available
  available = true
): void => {
  useEffect(() => {
    const id = setTimeout(() => void onSearch(text), 300);
    return () => clearTimeout(id);
  }, [text, onSearch, available]);
};

/** The messages a search found, under the title matches; clicking one shows its thread */
export const SearchHits = ({
  chat,
  text,
  onSelect
}: {
  chat: ChatModel;
  text: string;
  onSelect: (id: string) => void;
}) => {
  const q = text.trim();
  if (q.length < CHAT_SEARCH_MIN) return null;
  // Until the debounced search for this text runs, the hits are another query's
  const current = chat.search.query === q.slice(0, CHAT_SEARCH_MAX);
  const { hits, error } = chat.search;
  const loading = chat.search.loading || !current;
  const titles = new Map((chat.threads ?? []).map((t) => [t.id, t.title]));
  return (
    <section
      aria-label="Messages"
      className="flex min-w-0 flex-col gap-1 border-t px-2 pt-2 pb-1"
      data-search-hits
    >
      <h3 className="text-xs font-medium text-muted-foreground">Messages</h3>
      {error === null ? null : (
        <p role="alert" className="text-xs text-bad-text">
          {error}
        </p>
      )}
      {loading ? (
        <Loading className="px-0" />
      ) : error === null && hits.length === 0 ? (
        <p className="text-xs text-muted-foreground">No message matches.</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {hits.map((hit) => (
            <li key={`${hit.thread}-${hit.event}`}>
              <button
                type="button"
                data-hit={hit.event}
                onClick={() => onSelect(hit.thread)}
                className="flex w-full min-w-0 flex-col gap-0.5 rounded-md px-1 py-1.5 text-left hover:bg-muted/50"
              >
                <span className="truncate text-xs font-semibold">
                  {titles.get(hit.thread) ?? hit.title ?? 'Thread'}
                </span>
                <span className="text-xs wrap-anywhere text-muted-foreground">
                  {hit.snippet}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

/** The labels of the thread on show as chips with a remove each, and a box that adds one on Enter, suggesting those in use on other threads */
export const LabelEditor = ({
  thread,
  threads,
  busy,
  onLabel
}: {
  thread: ChatThread;
  threads: readonly ChatThread[];
  busy: boolean;
  /** Sets the whole list; true when it was taken */
  onLabel: (labels: readonly string[]) => Promise<boolean>;
}) => {
  const list = useId();
  const [text, setText] = useState('');
  const labels = threadLabels(thread);
  const options = usedLabels(threads).filter((l) => !labels.includes(l));
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1" data-labels>
      {labels.map((label) => (
        <span
          key={label}
          className="inline-flex h-6 items-center gap-1 rounded-full border border-border pr-1 pl-2 text-xs"
          data-label={label}
        >
          {label}
          <button
            type="button"
            aria-label={`Remove label ${label}`}
            disabled={busy}
            className="rounded-full p-0.5 hover:bg-muted disabled:opacity-50"
            onClick={() => void onLabel(labels.filter((l) => l !== label))}
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </span>
      ))}
      <form
        className="min-w-0"
        onSubmit={(e) => {
          e.preventDefault();
          const next = text.trim();
          if (next === '' || busy) return;
          void onLabel([...labels, next]).then((ok) => {
            if (ok) setText('');
          });
        }}
      >
        <Input
          aria-label="Add a label"
          placeholder="Add a label"
          list={list}
          className="h-7 w-32 text-base md:h-6 md:text-xs"
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
        />
        <datalist id={list}>
          {options.map((l) => (
            <option key={l} value={l} />
          ))}
        </datalist>
      </form>
    </div>
  );
};
