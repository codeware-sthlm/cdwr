'use client';

import { usePayload } from '@codeware/shared/ui/cms-renderer';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '@codeware/shared/ui/shadcn/components/command';
import { Kbd, KbdGroup } from '@codeware/shared/ui/shadcn/components/kbd';
import { docsUrl, groupBySection } from '@codeware/shared/util/docs/navigation';
import { t } from '@codeware/shared/util/i18n';
import { SearchIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';

type DocsSearchResult = { title: string; path: string; snippet: string };

type Status = 'idle' | 'loading' | 'success' | 'error';

const DEBOUNCE_MS = 200;

/** Mirrors the endpoint's minimum — shorter queries never leave the client */
const MIN_QUERY_LENGTH = 2;

const MAX_QUERY_LENGTH = 100;

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The snippet as text and `<mark>` elements around the words of the query */
function highlight(text: string, query: string): React.ReactNode {
  const words = query.split(/\s+/).filter(Boolean).map(escapeRegExp);
  if (words.length === 0) return text;

  // Splitting on a capture group puts the matches at the odd indexes
  return text
    .split(new RegExp(`(${words.join('|')})`, 'i'))
    .map((part, index) =>
      index % 2 === 1 ? (
        <mark key={index} className="rounded-xs bg-core-link/20 text-inherit">
          {part}
        </mark>
      ) : (
        <Fragment key={index}>{part}</Fragment>
      )
    );
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable);

/**
 * Search of the docs, in a command dialog.
 *
 * Opens on its button, on Cmd/Ctrl+K and on `/` outside of fields. The server
 * ranks the results, so the command list does not filter them again.
 */
export function DocsSearch({
  variant = 'field',
  sections
}: {
  /** `icon` is a button without text, for the phone header */
  variant?: 'field' | 'icon';
  /** The section of each doc by path, which results are grouped by */
  sections: Record<string, string>;
}) {
  const { locale, localizePath } = usePayload();
  const router = useRouter();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [results, setResults] = useState<Array<DocsSearchResult>>([]);

  const buttonRef = useRef<HTMLButtonElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    abortRef.current?.abort();
  }, []);

  // The layout renders the search twice (sidebar field and phone header icon),
  // one of them hidden: only the visible one answers the shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (buttonRef.current?.offsetParent === null) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((current) => !current);
      } else if (
        e.key === '/' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !isTyping(e.target)
      ) {
        e.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => cancel, [cancel]);

  const search = (value: string) => {
    cancel();
    const trimmed = value.trim();
    if (trimmed.length < MIN_QUERY_LENGTH) {
      setResults([]);
      setStatus('idle');
      return;
    }

    setStatus('loading');
    timerRef.current = setTimeout(() => {
      const controller = new AbortController();
      abortRef.current = controller;
      fetch(`/api/docs-search?q=${encodeURIComponent(trimmed)}`, {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal
      })
        .then((response) => {
          if (!response.ok) throw new Error(String(response.status));
          return response.json() as Promise<{
            results: Array<DocsSearchResult>;
          }>;
        })
        .then((data) => {
          setResults(data.results);
          setStatus('success');
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') {
            return;
          }
          setStatus('error');
        });
    }, DEBOUNCE_MS);
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      cancel();
      setQuery('');
      setResults([]);
      setStatus('idle');
    }
    setOpen(next);
  };

  const handleQueryChange = (value: string) => {
    const capped = value.slice(0, MAX_QUERY_LENGTH);
    setQuery(capped);
    search(capped);
  };

  const select = (path: string) => {
    handleOpenChange(false);
    router.push(localizePath(docsUrl(path)));
  };

  return (
    <>
      {variant === 'icon' ? (
        <Button
          ref={buttonRef}
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t(locale, 'docs.search')}
          onClick={() => setOpen(true)}
        >
          <SearchIcon aria-hidden="true" />
        </Button>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          onClick={() => setOpen(true)}
          className="flex w-full items-center gap-2 rounded-md border border-border/60 px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:border-border hover:text-core-headline"
        >
          <SearchIcon className="size-4 shrink-0" aria-hidden="true" />
          <span className="flex-1 text-left">{t(locale, 'docs.search')}</span>
          <Kbd className="border border-border/60">⌘K</Kbd>
        </button>
      )}

      <CommandDialog
        open={open}
        onOpenChange={handleOpenChange}
        title={t(locale, 'docs.search')}
        description={t(locale, 'docs.searchPlaceholder')}
      >
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={handleQueryChange}
            placeholder={t(locale, 'docs.searchPlaceholder')}
            maxLength={MAX_QUERY_LENGTH}
          />
          <CommandList className="max-h-96">
            {status === 'idle' && (
              <p className="px-3 py-4 text-sm text-muted-foreground">
                {t(locale, 'docs.searchHint')}
              </p>
            )}
            {status === 'loading' && (
              <p className="px-3 py-4 text-sm text-muted-foreground">
                {t(locale, 'docs.searchLoading')}
              </p>
            )}
            {status === 'error' && (
              <p className="px-3 py-4 text-sm text-muted-foreground">
                {t(locale, 'docs.searchError')}
              </p>
            )}
            {status === 'success' && results.length === 0 && (
              <CommandEmpty>{t(locale, 'docs.searchEmpty')}</CommandEmpty>
            )}
            {status === 'success' &&
              groupBySection(results, sections).map((group) => (
                <CommandGroup
                  key={group.section ?? ''}
                  heading={group.section ?? undefined}
                >
                  {group.results.map((result) => (
                    <CommandItem
                      key={result.path}
                      value={result.path}
                      onSelect={() => select(result.path)}
                      className="flex-col items-start gap-0.5"
                    >
                      <span className="font-medium text-core-headline">
                        {highlight(result.title, query)}
                      </span>
                      {result.snippet && (
                        <span className="line-clamp-2 text-xs text-muted-foreground">
                          {highlight(result.snippet, query)}
                        </span>
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
          </CommandList>
          <div className="hidden items-center gap-4 border-t px-3 py-2 text-xs text-muted-foreground sm:flex">
            <span className="flex items-center gap-1.5">
              <KbdGroup>
                <Kbd>↑</Kbd>
                <Kbd>↓</Kbd>
              </KbdGroup>
              {t(locale, 'docs.searchKeyMove')}
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>↵</Kbd>
              {t(locale, 'docs.searchKeyOpen')}
            </span>
            <span className="flex items-center gap-1.5">
              <Kbd>esc</Kbd>
              {t(locale, 'docs.searchKeyClose')}
            </span>
          </div>
        </Command>
      </CommandDialog>
    </>
  );
}
