import {
  SidebarInset,
  SidebarProvider
} from '@codeware/shared/ui/shadcn/components/sidebar';
import { cn } from '@codeware/shared/util/ui';
import { type ReactNode, useEffect, useState } from 'react';

import type { TenantsView } from '../../tenants/status';
import type { Model } from '../model';
import type { AgentTab, DeskState, QueueTab, SitesTab, View } from '../state';
import { deckFromData } from '../view/deck';
import type { Loop } from '../view/loops';
import { type Page, navCounts } from '../view/nav';
import type { Press } from '../view/needs-buttons';
import { needsRowsOf } from '../view/overview';
import type { WaitRow } from '../view/waiting';

import { AppSidebar } from './app-sidebar';
import { BottomBar } from './bottom-bar';
import { CommandSearch } from './command-search';
import { panePage } from './detail-pane';
import { ShellHeader } from './shell-header';

/** What the shell's controls do; the page sends the commands and renders again */
export type ShellActions = {
  /** `keep` leaves focus on the sidebar row or the bottom tab that was clicked */
  onPage: (view: View, focus?: 'keep') => void;
  onSettings: () => void;
  /** Opens a new chat thread with a ticket draft started in the box: the phone's quick capture */
  onCapture: () => void;
  onPause: (kind: 'pause' | 'resume') => void;
  onTicket: (id: string) => void;
  /** Shows the Cinema page with the idea's card on the stage */
  onIdea: (id: string) => void;
  /** Shows a tab of the Queue page, without its pane */
  onQueue: (tab: QueueTab) => void;
  /** Shows a tab of the Sites page, without its pane */
  onSites: (tab: SitesTab) => void;
  /** Shows a tab of the Agent page, without its pane */
  onAgent: (tab: AgentTab) => void;
  /** Sends a Needs you press from the search */
  onPress: (p: Press) => void;
};

type Props = {
  m: Model;
  state: DeskState;
  /** The Activity seen mark in ms, which the Activity row's badge counts from; null while unknown */
  activityMark?: number | null;
  /** What the sidebar's counts and the search read: the platform's state and what waits on you */
  tenants: TenantsView;
  /** The site whose pane is drawn; null when none is, even if the page names one that has no row */
  siteKey: string | null;
  /** The run or host whose pane is drawn, with its crumb; a null id when none is */
  agentItem: { id: string | null; label?: string };
  waits: readonly WaitRow[];
  /** Every open loop, which the Overview row counts the waiting ones of */
  loops?: readonly Loop[];
  now: Date;
  /** The connection line's text: Updated 14:02 */
  fresh: string;
  actions: ShellActions;
  children: ReactNode;
};

/** Whether typing goes to the target already, so a shortcut must leave it alone */
const typingIn = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest(
    'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
  ) !== null;

/** The frame around every page: the sidebar, the header, the search and the phone's bottom bar */
export const Shell = ({
  m,
  state,
  activityMark = null,
  tenants,
  siteKey,
  agentItem,
  waits,
  loops = [],
  now,
  fresh,
  actions,
  children
}: Props) => {
  const [searching, setSearching] = useState(false);
  const counts = navCounts(
    m,
    tenants,
    { activity: state.data.activity, mark: activityMark },
    {
      notReady: deckFromData(m, state.data, state.ui.refineFilter, new Date())
        .cards.length,
      pile: state.data.deck?.pile.length ?? 0
    },
    loops
  );
  const bounded = panePage(state.ui.view);
  const sites =
    tenants.kind === 'ready' ? tenants.tenants.map((t) => t.row.key) : [];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const slash = e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey;
      const k = e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey);
      if ((!slash && !k) || e.defaultPrevented) return;
      // `/` leaves a field and an open dialog alone; ⌘K opens or closes the search from anywhere
      if (
        slash &&
        (typingIn(e.target) || document.querySelector('[role="dialog"]'))
      )
        return;
      e.preventDefault();
      setSearching((open) => (k ? !open : true));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // A click on the sidebar or the bottom bar leaves focus on what was clicked
  const goKeep = (page: Page) => actions.onPage(page, 'keep');
  const go = (page: Page) => actions.onPage(page);
  return (
    <SidebarProvider>
      <AppSidebar
        m={m}
        view={state.ui.view}
        counts={counts}
        connection={state.data.connection}
        fresh={fresh}
        onPage={goKeep}
        onSettings={actions.onSettings}
      />
      {/* On a wide screen a page with a pane is framed by the screen and the content area under
          the header scrolls, so the list and the pane can each get a scroll of their own */}
      <SidebarInset
        className={cn('min-w-0', bounded && 'xl:h-dvh xl:overflow-hidden')}
      >
        <ShellHeader
          m={m}
          view={state.ui.view}
          queue={{ tab: state.ui.queueTab, ticket: state.ui.queueTicket }}
          sites={{ tab: state.ui.sitesTab, key: siteKey }}
          agent={{ tab: state.ui.agentTab, ...agentItem }}
          onQueue={actions.onQueue}
          onSites={actions.onSites}
          onAgent={actions.onAgent}
          onSearch={() => setSearching(true)}
          onCapture={actions.onCapture}
          onPause={actions.onPause}
        />
        <div
          className={cn(
            'flex flex-1 flex-col gap-4 px-4 pt-4 pb-above-bar md:px-6 md:pt-5 md:pb-6',
            bounded && 'xl:min-h-0 xl:overflow-y-auto'
          )}
        >
          {children}
        </div>
        <BottomBar
          m={m}
          view={state.ui.view}
          counts={counts}
          connection={state.data.connection}
          fresh={fresh}
          onPage={goKeep}
          onSettings={actions.onSettings}
        />
      </SidebarInset>
      <CommandSearch
        m={m}
        state={state}
        sites={sites}
        needs={needsRowsOf(waits)}
        now={now}
        open={searching}
        onOpenChange={setSearching}
        onTicket={actions.onTicket}
        onIdea={actions.onIdea}
        onPage={go}
        onPress={actions.onPress}
      />
    </SidebarProvider>
  );
};
