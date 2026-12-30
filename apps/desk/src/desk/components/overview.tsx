import type { PlatformApi } from '../../tenants/actions';
import type { TenantsView } from '../../tenants/status';
import type { Model } from '../model';
import type { DeskState, SitesTab, View } from '../state';
import type { Page } from '../view/nav';
import type { Press } from '../view/needs-buttons';
import {
  type Motion,
  type NeedsRow,
  activityRows,
  agentWidget,
  databaseWidget,
  sentryWidget,
  sitesWidget
} from '../view/overview';

import { ActivityFeed, DESKTOP_ACTIVITY } from './activity-feed';
import type { OnCopy } from './copy-command';
import { NeedsYou } from './needs-you';
import { Alert } from './problems';
import { StateWidgetCard } from './state-widget';
import { WidgetActions } from './widget-actions';

/** What the Overview's buttons do */
export type OverviewActions = {
  onPage: (view: View) => void;
  /** Opens a tab of the Sites page */
  onSites: (tab: SitesTab) => void;
  onPress: (press: Press) => void;
  /** Opens the Needs you tab with its snoozed fold open */
  onSnoozed: () => void;
  onSeeProblems: () => void;
  /** Copies a gap's fix command, or selects it when the clipboard is blocked */
  onCopy: OnCopy;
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
  needs: readonly NeedsRow[];
  actions: OverviewActions;
};

/** The Overview: the four state cards, the problems, what needs you beside the latest activity */
export const Overview = ({
  m,
  state,
  now,
  platform,
  tenants,
  motions,
  needs,
  actions
}: Props) => {
  const widgets = [
    sitesWidget(tenants, motions, now),
    databaseWidget(tenants, now),
    sentryWidget(m, tenants, now),
    agentWidget(m, state.details, now)
  ];
  const go = (page: Page, tab?: SitesTab) =>
    tab ? actions.onSites(tab) : actions.onPage(page);
  return (
    <div className="flex flex-col gap-4">
      <section
        aria-label="State"
        className="grid grid-cols-2 gap-2 md:gap-3 xl:grid-cols-4"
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
      <section className="grid gap-4 lg:grid-cols-5">
        <NeedsYou
          m={m}
          state={state}
          now={now}
          rows={needs}
          onPress={actions.onPress}
          threads={state.data.chatThreads ?? []}
          onSnoozed={actions.onSnoozed}
          onAll={() => go('needs')}
          onCopy={actions.onCopy}
          onTicket={actions.onTicket}
        />
        <ActivityFeed
          rows={activityRows(state.data.activity, DESKTOP_ACTIVITY)}
          loaded={state.data.activity !== null}
          onAll={() => go('activity')}
        />
      </section>
    </div>
  );
};
