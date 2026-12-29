import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '@codeware/shared/ui/shadcn/components/command';
import { useRef, useState } from 'react';

import type { Model } from '../model';
import { type DeskState, pagesOn } from '../state';
import { canonicalId } from '../view/ids';
import { PAGE_TITLE, type Page } from '../view/nav';
import type { Press } from '../view/needs-buttons';
import type { NeedsRow } from '../view/overview';
import { type SearchPlace, searchTickets } from '../view/search';
import { searchActions } from '../view/search-actions';

import { PAGE_ICON } from './nav-icons';
import { PHONE, useMedia } from './sheet';

// The search: finds a ticket among everything the desk holds, or goes to a page or a site

type Option = {
  ticket: string;
  title: string;
  where: SearchPlace[];
  /** An idea opens on the Cinema page */
  idea: boolean;
  /** An id the desk may not hold: offered as "Open COD-n" */
  typed: boolean;
};

/** The options a query offers: its hits, else the id it names, else none */
const optionsOf = (m: Model, state: DeskState, query: string): Option[] => {
  const hits = searchTickets(m, state, query);
  if (hits.length) return hits.map((h) => ({ ...h, typed: false }));
  const id = canonicalId(query);
  return id
    ? [{ ticket: id, title: '', where: [], idea: false, typed: true }]
    : [];
};

const SitesIcon = PAGE_ICON.sites;

type Props = {
  m: Model;
  state: DeskState;
  /** The tenants' slugs, which take you to Sites */
  sites: readonly string[];
  /** The Needs you rows, whose presses a typed id offers */
  needs: readonly NeedsRow[];
  now: Date;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTicket: (id: string) => void;
  /** Puts an idea's card on the Cinema stage */
  onIdea: (id: string) => void;
  onPage: (page: Page) => void;
  /** Sends a Needs you press, as the row's button does */
  onPress: (p: Press) => void;
};

/** The command dialog: a typed ticket's actions, tickets from the desk's own search, the pages and the sites */
export const CommandSearch = ({
  m,
  state,
  sites,
  needs,
  now,
  open,
  onOpenChange,
  onTicket,
  onIdea,
  onPage,
  onPress
}: Props) => {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const options = q ? optionsOf(m, state, query) : [];
  const acts = searchActions(m, state, needs, query, now.getTime());
  const phone = useMedia(PHONE);
  const pages = pagesOn(phone ? 'phone' : 'desktop').filter((p) =>
    PAGE_TITLE[p].toLowerCase().includes(q)
  );
  const found = sites.filter((s) => q && s.toLowerCase().includes(q));

  // A page change waits for the dialog to be gone: Radix then hands focus back to what opened
  // the search, which would undo the page's own
  const after = useRef<(() => void) | null>(null);

  const close = () => {
    onOpenChange(false);
    setQuery('');
  };

  const goTo = (page: Page) => {
    after.current = () => onPage(page);
    close();
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setQuery('');
      }}
      title="Search"
      description="Find a ticket, a site or a page, or act on a waiting ticket"
      onCloseAutoFocus={(event) => {
        const next = after.current;
        after.current = null;
        if (!next) return;
        event.preventDefault();
        next();
      }}
    >
      <Command shouldFilter={false}>
        <CommandInput
          placeholder="Search tickets, sites…"
          value={query}
          onValueChange={setQuery}
        />
        <CommandList>
          <CommandEmpty>No ticket matches</CommandEmpty>
          {acts.actions.length ? (
            <CommandGroup heading="Actions">
              {acts.actions.map((a, i) => (
                <CommandItem
                  // By place, so a first Merge keeps the highlight as it turns into Confirm merge
                  key={i}
                  value={`action ${i}`}
                  disabled={a.disabled}
                  onSelect={() => {
                    onPress(a.press);
                    if (!a.keepOpen) close();
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{a.label}</span>
                  {a.disabled && a.title ? (
                    <span className="text-xs text-muted-foreground">
                      {a.title}
                    </span>
                  ) : null}
                  {a.note ? (
                    <span className="text-xs text-muted-foreground">
                      {a.note}
                    </span>
                  ) : null}
                </CommandItem>
              ))}
              {acts.note ? (
                <p className="px-2 py-1 text-xs text-muted-foreground">
                  {acts.note}
                </p>
              ) : null}
            </CommandGroup>
          ) : null}
          {options.length ? (
            <CommandGroup heading="Tickets">
              {options.map((o) => (
                <CommandItem
                  key={o.ticket}
                  value={o.ticket}
                  onSelect={() => {
                    (o.idea ? onIdea : onTicket)(o.ticket);
                    close();
                  }}
                >
                  {o.typed ? (
                    `Open ${o.ticket}`
                  ) : (
                    <>
                      <span className="font-mono text-xs font-semibold">
                        {o.ticket}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{o.title}</span>
                      {o.where.map((w) => (
                        <Badge key={w} variant="muted">
                          {w}
                        </Badge>
                      ))}
                    </>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
          {found.length ? (
            <CommandGroup heading="Sites">
              {found.map((slug) => (
                <CommandItem
                  key={slug}
                  value={`site ${slug}`}
                  onSelect={() => goTo('sites')}
                >
                  <SitesIcon />
                  {slug}
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
          {pages.length ? (
            <CommandGroup heading="Go to">
              {pages.map((page) => {
                const Icon = PAGE_ICON[page];
                return (
                  <CommandItem
                    key={page}
                    value={`page ${page}`}
                    onSelect={() => goTo(page)}
                  >
                    <Icon />
                    {PAGE_TITLE[page]}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          ) : null}
        </CommandList>
      </Command>
    </CommandDialog>
  );
};
