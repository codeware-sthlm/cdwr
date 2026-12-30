import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@codeware/shared/ui/shadcn/components/dialog';
import type { TenantApp } from '@codeware/shared/util/platform-problems';
import { useRef, useState } from 'react';

import {
  NO_HOST_TITLE,
  type PlatformApi,
  ROLLBACK_EXPLAIN,
  sharedSha
} from '../../tenants/actions';
import { SlugConfirm, useSend } from '../../tenants/confirm';
import type { TenantsView } from '../../tenants/status';
import { platformCommandKey } from '../commands';
import type { SitesTab } from '../state';
import type { Page } from '../view/nav';
import { type StateWidget, WIDGET_PART } from '../view/overview';

import { MoreMenu } from './more-menu';

type Ask = 'restart' | 'rollback';

/** The app a widget's action names, in the tenant's row; null when the platform data does not hold it */
const appOf = (
  view: TenantsView,
  tenant: string,
  name: string
): TenantApp | null =>
  view.kind === 'ready'
    ? (view.tenants
        .find((t) => t.row.key === tenant)
        ?.row.apps.find((a) => a.app === name) ?? null)
    : null;

const TEXT: Record<Ask, string> = { restart: 'Restart', rollback: 'Revert' };

type Props = {
  widget: StateWidget;
  tenants: TenantsView;
  platform: PlatformApi;
  onPage: (page: Page, tab?: SitesTab) => void;
};

/**
 * A widget's buttons: the first as a button, the rest in a ⋯ menu. Restart and Revert send through the platform commands, after the same
 * confirmation as the Sites page: the tenant's slug typed. Open goes to the page.
 */
export const WidgetActions = ({ widget, tenants, platform, onPage }: Props) => {
  const [asking, setAsking] = useState<Ask | null>(null);
  const { busy, failed, send, clear } = useSend(platform);
  const moreRef = useRef<HTMLButtonElement>(null);
  // Chosen in the menu, opened once the menu has closed so the dialog keeps focus
  const chosen = useRef<Ask | null>(null);
  const fromMenu = useRef(false);
  const action = widget.action;
  if (!action) return null;

  const app =
    action.kind === 'open' ? null : appOf(tenants, action.tenant, action.app);
  if (action.kind === 'open' || !app) {
    const { page, tab }: { page: Page; tab?: SitesTab } =
      action.kind === 'open' ? action : WIDGET_PART[widget.part];
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="relative z-10 text-sm"
        onClick={() => (tab ? onPage(page, tab) : onPage(page))}
      >
        Open
      </Button>
    );
  }

  const slug = action.tenant;
  const asks: Ask[] = [
    ...(app.kind === 'cms' ? (['restart'] as const) : []),
    ...(app.kind === 'cms' || app.kind === 'headless'
      ? (['rollback'] as const)
      : [])
  ];
  const keyOf = (ask: Ask) => platformCommandKey(ask, app.app);
  const sending = (ask: Ask) =>
    busy === keyOf(ask) ||
    platform.commands.get(keyOf(ask))?.state === 'pending';
  const off = !platform.can || platform.host === null;
  const error = asks.map((ask) => failed[keyOf(ask)]).find(Boolean);

  const title =
    platform.host === null
      ? NO_HOST_TITLE
      : platform.can
        ? undefined
        : 'No control token';
  const ask = (a: Ask) => () => {
    setAsking(a);
    clear(keyOf(a));
  };
  const [first, ...rest] = asks;

  return (
    <>
      {first ? (
        <Button
          type="button"
          size="sm"
          className="relative z-10 text-sm"
          data-platform={`${first} ${app.app}`}
          disabled={off || sending(first)}
          title={title}
          onClick={ask(first)}
        >
          {sending(first) ? `${TEXT[first]}…` : TEXT[first]}
        </Button>
      ) : null}
      {rest.length ? (
        <MoreMenu
          label={`More actions for ${app.app}`}
          className="relative z-10"
          triggerRef={moreRef}
          onCloseAutoFocus={(e) => {
            const a = chosen.current;
            if (!a) return;
            e.preventDefault();
            chosen.current = null;
            fromMenu.current = true;
            ask(a)();
          }}
          items={rest.map((a) => ({
            label: sending(a) ? `${TEXT[a]}…` : TEXT[a],
            title,
            disabled: off || sending(a),
            onSelect: () => {
              chosen.current = a;
            }
          }))}
        />
      ) : null}
      {error ? (
        <span className="text-xs text-bad-text" role="status">
          {error}
        </span>
      ) : null}
      <Dialog
        open={asking !== null}
        onOpenChange={(o) => !o && setAsking(null)}
      >
        <DialogContent
          onCloseAutoFocus={(e) => {
            if (!fromMenu.current) return;
            e.preventDefault();
            fromMenu.current = false;
            moreRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {asking ? `${TEXT[asking]} ${app.app}` : ''}
            </DialogTitle>
            <DialogDescription>
              {asking === 'rollback'
                ? ROLLBACK_EXPLAIN.join(' ')
                : `Restarts the machines of ${app.app}.`}
            </DialogDescription>
          </DialogHeader>
          {asking ? (
            <SlugConfirm
              key={asking}
              className="grid gap-4"
              id="widget-confirm"
              slug={slug}
              text={`${TEXT[asking]} ${app.app}`}
              onConfirm={() => {
                setAsking(null);
                send(keyOf(asking), asking, {
                  tenant: slug,
                  app: app.app,
                  sha: sharedSha(app)
                });
              }}
              onCancel={() => setAsking(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
};
