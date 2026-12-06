import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@codeware/shared/ui/shadcn/components/dialog';
import type { TenantApp } from '@codeware/shared/util/platform-problems';
import { useState } from 'react';

import {
  NO_HOST_TITLE,
  type PlatformApi,
  ROLLBACK_EXPLAIN,
  sharedSha
} from '../../tenants/actions';
import { SlugConfirm, useSend } from '../../tenants/confirm';
import type { TenantsView } from '../../tenants/status';
import { platformCommandKey } from '../commands';
import type { Page } from '../view/nav';
import type { StateWidget } from '../view/overview';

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
  onPage: (page: Page) => void;
};

/**
 * A widget's buttons. Restart and Revert send through the platform commands, after the same
 * confirmation as the Sites page: the tenant's slug typed. Open goes to the page.
 */
export const WidgetActions = ({ widget, tenants, platform, onPage }: Props) => {
  const [asking, setAsking] = useState<Ask | null>(null);
  const { busy, failed, send, clear } = useSend(platform);
  const action = widget.action;
  if (!action) return null;

  const app =
    action.kind === 'open' ? null : appOf(tenants, action.tenant, action.app);
  if (action.kind === 'open' || !app) {
    const page = action.kind === 'open' ? action.page : widget.part;
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="relative z-10"
        onClick={() => onPage(page)}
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

  return (
    <>
      {asks.map((ask, n) => (
        <Button
          key={ask}
          type="button"
          variant={n === 0 ? 'default' : 'outline'}
          size="sm"
          className="relative z-10"
          data-platform={`${ask} ${app.app}`}
          disabled={off || sending(ask)}
          title={
            platform.host === null
              ? NO_HOST_TITLE
              : platform.can
                ? undefined
                : 'No control token'
          }
          onClick={() => {
            setAsking(ask);
            clear(keyOf(ask));
          }}
        >
          {sending(ask) ? `${TEXT[ask]}…` : TEXT[ask]}
        </Button>
      ))}
      {error ? (
        <span className="text-bad-text text-xs" role="status">
          {error}
        </span>
      ) : null}
      <Dialog
        open={asking !== null}
        onOpenChange={(o) => !o && setAsking(null)}
      >
        <DialogContent>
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
