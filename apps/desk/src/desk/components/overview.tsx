import type { PlatformApi } from '../../tenants/actions';
import type { TenantsView } from '../../tenants/status';
import type { Model } from '../model';
import {
  type DeskState,
  type QueueTab,
  type SitesTab,
  type View,
  bucketsLoaded
} from '../state';
import type { Loop } from '../view/loops';
import type { Page } from '../view/nav';
import {
  type Press,
  loopButtonsOf,
  loopSecondaryOf
} from '../view/needs-buttons';
import {
  type Motion,
  type NeedsRow,
  agentWidget,
  databaseWidget,
  deploysWidget,
  sentryWidget,
  sitesWidget
} from '../view/overview';
import {
  type FlowTarget,
  comingUp,
  decideCounts,
  digestOf,
  inFlight
} from '../view/overview-flow';

import { InFlight } from './in-flight';
import { OpenLoops } from './open-loops';
import { ComingUpCard, DecideCard, SinceCard } from './overview-aside';
import { Alert } from './problems';
import { StateWidgetCard } from './state-widget';
import { WidgetActions } from './widget-actions';

/** What the Overview's buttons do */
export type OverviewActions = {
  onPage: (view: View) => void;
  /** Opens a tab of the Sites page */
  onSites: (tab: SitesTab) => void;
  /** Opens a tab of the Queue page */
  onQueue: (tab: QueueTab) => void;
  onPress: (press: Press) => void;
  onSeeProblems: () => void;
  /** Opens the pane of a ticket */
  onTicket: (id: string) => void;
};

type Props = {
  m: Model;
  state: DeskState;
  now: Date;
  platform: PlatformApi;
  tenants: TenantsView;
  /** What is happening to the sites now, worked out once by the page */
  motions: readonly Motion[];
  /** Every loop still open, worked out once by the page */
  loops: readonly Loop[];
  needs: readonly NeedsRow[];
  actions: OverviewActions;
  /** The Overview mark in ms, read when the Overview shows (see `OverviewSeen`) */
  mark: number | null;
};

/** The Overview:the state cards, the problems, the stages in flight, the open loops beside what can wait */
export const Overview = ({
  m,
  state,
  now,
  platform,
  tenants,
  motions,
  loops,
  needs,
  actions,
  mark
}: Props) => {
  const { data } = state;
  const widgets = [
    sitesWidget(tenants, motions, now),
    deploysWidget(loops, motions, m, tenants, now),
    databaseWidget(tenants, now),
    sentryWidget(m, tenants, now),
    agentWidget(m, state.details, now)
  ];
  const buttonOf = loopButtonsOf(m, state, needs, now.getTime());
  const go = (page: Page, tab?: SitesTab) =>
    tab ? actions.onSites(tab) : actions.onPage(page);
  const open = (target: FlowTarget) =>
    target.page === 'queue'
      ? actions.onQueue(target.tab)
      : actions.onPage(target.page);
  return (
    <div className="flex flex-col gap-4">
      <section
        aria-label="State"
        className="grid grid-cols-2 gap-2 md:gap-3 xl:grid-cols-5"
      >
        {widgets.map((w) => (
          <StateWidgetCard
            key={w.part}
            widget={w}
            onPage={go}
            actions={
              w.action ? (
                <WidgetActions
                  widget={w}
                  tenants={tenants}
                  platform={platform}
                  onPage={go}
                />
              ) : null
            }
          />
        ))}
      </section>
      {m.problems.length ? (
        <Alert m={m} onSeeProblems={actions.onSeeProblems} />
      ) : null}
      <InFlight
        stages={inFlight(m, data.flow?.segments ?? null, now)}
        onOpen={open}
        onAll={() => actions.onQueue('table')}
      />
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="min-w-0 lg:col-span-3">
          <OpenLoops
            loops={loops}
            buttonOf={buttonOf}
            secondaryOf={loopSecondaryOf(m, state)}
            now={now}
            onPress={actions.onPress}
            onTicket={actions.onTicket}
            onSites={actions.onSites}
            onAll={() => actions.onQueue('loops')}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
          <DecideCard rows={decideCounts(m, data, now)} onOpen={open} />
          <SinceCard
            digest={digestOf(mark, m, tenants, data, bucketsLoaded(data), now)}
            now={now}
            onActivity={() => go('activity')}
          />
          <ComingUpCard
            rows={comingUp(m, data.deck?.later ?? null, now)}
            now={now}
            onOpen={open}
          />
        </div>
      </section>
    </div>
  );
};
