import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@codeware/shared/ui/shadcn/components/dialog';
import { utcClock } from '@codeware/shared/util/platform-problems';
import { cn } from '@codeware/shared/util/ui';
import { LoaderCircle } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';

import {
  NO_HOST_TITLE,
  type PlatformApi,
  commandNote,
  passwordPaths
} from '../../tenants/actions';
import { SlugConfirm, useSend } from '../../tenants/confirm';
import { NONE, dayTime, elapsed, plural } from '../format';
import type { Press } from '../view/needs-buttons';
import type {
  DegradedWhy,
  PaneAction,
  PaneApp,
  SitePane as SitePaneView
} from '../view/sites';

import { DetailPane } from './detail-pane';
import { MoreMenu } from './more-menu';
import { StateLabel } from './sites-page';
import { StatusBadge } from './status-badge';
import { Section } from './ticket-pane';

type Props = {
  pane: SitePaneView;
  now: Date;
  platform: PlatformApi;
  onClose: () => void;
  onPress: (press: Press) => void;
  /** Shows the Deploys tab */
  onDeploys: () => void;
};

/**
 * Open site as the one button under the title, the commands behind a ⋯ menu on the header line;
 * each asks for the tenant's slug in a dialog before it is sent
 */
const useActions = ({
  pane,
  platform,
  onPress
}: Pick<Props, 'pane' | 'platform' | 'onPress'>): {
  actions: ReactNode;
  menu: ReactNode;
} => {
  // The command asked for, by id: what is sent is read from the pane as it stands at the confirm
  const [askingId, setAskingId] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const { busy, failed, send, clear } = useSend(platform);
  const moreRef = useRef<HTMLButtonElement>(null);
  // Chosen in the menu, asked once the menu has closed so the dialog keeps focus
  const chosen = useRef<string | null>(null);
  const fromMenu = useRef(false);
  const off = !platform.can || platform.host === null;
  const title =
    platform.host === null
      ? NO_HOST_TITLE
      : platform.can
        ? undefined
        : 'No control token';
  const sending = (a: PaneAction) =>
    busy === a.key || platform.commands.get(a.key)?.state === 'pending';
  const current = (id: string | null): PaneAction | null =>
    pane.actions.find((a) => a.id === id) ?? null;
  const asking = current(askingId);
  // The command vanished from the pane while its dialog was open: drop the ask
  if (askingId !== null && asking === null) {
    setAskingId(null);
    setGone(true);
  }
  const url = pane.url;
  const ask = (a: PaneAction) => {
    setAskingId(a.id);
    setGone(false);
    clear(a.key);
  };
  const confirm = () => {
    const fresh = current(askingId);
    setAskingId(null);
    if (!fresh) {
      setGone(true);
      return;
    }
    send(fresh.key, fresh.kind, fresh.args);
  };
  // One line per command key; the gate's open and close share one
  const statuses = [
    ...new Map(pane.actions.map((a) => [a.key, a] as const)).values()
  ].flatMap((a) => {
    const failure = failed[a.key];
    const text = commandNote(platform.commands.get(a.key), failure);
    return text
      ? [
          {
            key: a.key,
            text: `${a.kind === 'gate' ? 'Site gate' : a.text}: ${text}`,
            bad:
              Boolean(failure) ||
              platform.commands.get(a.key)?.state === 'refused'
          }
        ]
      : [];
  });
  const gate = pane.actions.find((a) => a.kind === 'gate');
  const gateState = gate ? platform.commands.get(gate.key) : undefined;
  const paths =
    gateState?.state === 'applied' && gateState.action === 'close'
      ? passwordPaths(pane.key, pane.apps)
      : [];
  const hasStatus = Boolean(statuses.length || gone || paths.length);
  const actions =
    url || hasStatus ? (
      <>
        {url ? (
          <Button
            type="button"
            size="sm"
            className="text-sm"
            data-press="url"
            onClick={() => onPress({ kind: 'url', url })}
          >
            Open site
          </Button>
        ) : null}
        {hasStatus ? (
          <div className="flex w-full flex-col gap-0.5 text-xs" role="status">
            {gone ? (
              <span className="text-muted-foreground">
                That command is no longer available, so nothing was sent.
              </span>
            ) : null}
            {statuses.map((s) => (
              <span
                key={s.key}
                className={cn(
                  'wrap-anywhere',
                  s.bad ? 'text-bad-text' : 'text-muted-foreground'
                )}
                data-platform-status={s.key}
              >
                {s.text}
              </span>
            ))}
            {paths.length ? (
              <span
                className="flex flex-col gap-0.5 text-muted-foreground"
                data-platform-password
              >
                <span>The password is in Infisical:</span>
                {paths.map((path) => (
                  <span key={path} className="font-mono">
                    {path}
                  </span>
                ))}
              </span>
            ) : null}
          </div>
        ) : null}
      </>
    ) : null;
  const menu = (
    <>
      {pane.actions.length ? (
        <MoreMenu
          label={`More actions for ${pane.name}`}
          triggerRef={moreRef}
          onCloseAutoFocus={(e) => {
            const id = chosen.current;
            const a = current(id);
            if (!id) return;
            e.preventDefault();
            chosen.current = null;
            fromMenu.current = true;
            if (a) ask(a);
            else setGone(true);
          }}
          items={pane.actions.map((a) => ({
            label: sending(a) ? `${a.text}…` : a.text,
            title,
            disabled: off || sending(a),
            data: a.id,
            onSelect: () => {
              chosen.current = a.id;
            }
          }))}
        />
      ) : null}
      <Dialog
        open={asking !== null}
        onOpenChange={(o) => !o && setAskingId(null)}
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
            <DialogTitle>{asking?.text ?? ''}</DialogTitle>
            <DialogDescription>
              {asking?.explain?.join(' ') ||
                `${asking?.text ?? ''} on ${pane.name}.`}
            </DialogDescription>
          </DialogHeader>
          {asking ? (
            <SlugConfirm
              key={asking.id}
              className="grid gap-4"
              id="site-confirm"
              slug={pane.key}
              text={asking.text}
              danger={asking.danger}
              onConfirm={confirm}
              onCancel={() => setAskingId(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
  return { actions, menu };
};

// A failed health check wins over a deploy in motion, so an outage never reads as an update
const appBadge = (a: PaneApp) =>
  a.health?.ok === false ? (
    <StatusBadge tone="bad">down</StatusBadge>
  ) : a.moving ? (
    <StatusBadge tone="info">updating</StatusBadge>
  ) : a.machines.includes('started') ? (
    <StatusBadge tone="ok">started</StatusBadge>
  ) : a.health?.asleep ? (
    <StatusBadge tone="muted">asleep</StatusBadge>
  ) : (
    <StatusBadge tone="muted">{a.machines[0] ?? 'unknown'}</StatusBadge>
  );

/** Fly's verdict, then the nightly request; a row from before Fly's checks shows the request of its tick */
const healthLine = (h: PaneApp['health']): string => {
  if (!h) return 'health not read';
  const fly = h.reason ?? (h.asleep ? 'asleep' : 'Fly checks pass');
  const p = h.probe;
  if (p)
    return `${fly} · nightly request ${p.status ?? 'no answer'}${p.ms === null ? '' : ` in ${p.ms} ms`} at ${utcClock(p.at)} UTC`;
  // A row from before Fly's checks carries only the request of its tick
  if (h.reason !== null || h.asleep || (h.ok && h.status === null)) return fly;
  if (h.status === null) return 'health no answer';
  return `health ${h.status}${h.ms === null ? '' : ` · ${h.ms} ms`}`;
};

const AppCard = ({ app }: { app: PaneApp }) => (
  <Card className="gap-1.5 px-4 py-3 ring-border" data-app={app.app}>
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-semibold">{app.kind}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
        {app.app}
      </span>
      {appBadge(app)}
    </div>
    <p className="text-xs text-muted-foreground">
      <span className="font-mono">{app.version ?? 'no commit read'}</span>
      {app.tag ? ` · ${app.tag}` : ''}
      {app.behind ? ' · behind' : ''}
      {app.region ? ` · ${app.region}` : ''}
      {app.memoryMb ? ` · ${app.memoryMb} MB` : ''}
    </p>
    <p className="text-xs text-muted-foreground">{healthLine(app.health)}</p>
  </Card>
);

/** Who holds the degraded site's Sentry issue: its open ticket, or the closed one the issue came back after */
const WhyWho = ({ who }: { who: DegradedWhy['who'] }) => {
  switch (who.kind) {
    case 'ticket':
      return (
        <>
          On it:{' '}
          <a
            className="underline"
            href={who.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {who.id} {who.title}
          </a>
        </>
      );
    case 'came-back':
      return (
        <>
          Came back after{' '}
          <a
            className="underline"
            href={who.url}
            target="_blank"
            rel="noopener noreferrer"
            title={who.title}
          >
            {who.id}
          </a>{' '}
          ({who.outcome})
        </>
      );
    case 'nobody':
      return <>On it: Nobody yet</>;
  }
};

/** The pane of a site on the Sites page: what is happening to it, its apps, its facts and what came before */
export const SitePane = ({
  pane,
  now,
  platform,
  onClose,
  onPress,
  onDeploys
}: Props) => {
  const { actions, menu } = useActions({ pane, platform, onPress });
  return (
    <DetailPane
      label={`Site ${pane.name}`}
      header={
        <>
          <StateLabel state={pane.state} />
          {pane.since === null ? null : (
            <span className="text-xs text-muted-foreground">
              since {dayTime(pane.since, now.getTime())}
            </span>
          )}
        </>
      }
      title={pane.name}
      menu={menu}
      actions={actions}
      onClose={onClose}
    >
      {pane.happening.length ? (
        <Section title="Happening now">
          <ul className="flex flex-col gap-2 text-xs" data-section="happening">
            {pane.happening.map((h) => (
              <li key={h.label} className="flex flex-col gap-1">
                <span className="flex items-center gap-2 font-semibold">
                  <LoaderCircle
                    className="size-3.5 text-info-text motion-safe:animate-spin"
                    aria-hidden="true"
                  />
                  {h.label}
                  <span className="ml-auto font-mono font-normal text-muted-foreground">
                    started {dayTime(h.since, now.getTime())} ·{' '}
                    {elapsed(now.getTime() - h.since)}
                  </span>
                </span>
                {h.run ? (
                  <span className="text-muted-foreground">
                    run #{h.run.runId} · {h.run.label}
                  </span>
                ) : null}
              </li>
            ))}
            {pane.apps
              .filter((a) => a.moving)
              .map((a) => (
                <li
                  key={a.app}
                  className="flex items-center gap-2 text-muted-foreground"
                >
                  <span className="font-mono">{a.app}</span>
                  <span className="ml-auto">
                    {a.machines.length ? a.machines.join(', ') : 'not read'}
                  </span>
                </li>
              ))}
          </ul>
        </Section>
      ) : null}
      {pane.why ? (
        <Section title="Why degraded">
          <div className="flex flex-col gap-1 text-xs" data-section="why">
            <span className="font-semibold">{pane.why.why}</span>
            {pane.why.evidence ? (
              <span className="text-muted-foreground">{pane.why.evidence}</span>
            ) : null}
            <span className="text-muted-foreground">
              {plural(pane.why.count, 'open problem', 'open problems')}
              {pane.why.since === null
                ? ''
                : ` · since ${dayTime(pane.why.since, now.getTime())}`}
            </span>
            <span data-why-who>
              <WhyWho who={pane.why.who} />
            </span>
            {pane.why.next ? (
              <span className="text-muted-foreground">
                Next: {pane.why.next}
              </span>
            ) : null}
          </div>
        </Section>
      ) : null}
      <Section title="Apps">
        <div className="flex flex-col gap-2" data-section="apps">
          {pane.apps.length ? (
            pane.apps.map((a) => <AppCard key={a.app} app={a} />)
          ) : (
            <p className="text-xs text-muted-foreground">No app is recorded.</p>
          )}
        </div>
      </Section>
      <Section title="Facts">
        <dl className="grid grid-cols-3 gap-x-3 gap-y-1.5 text-xs">
          {pane.facts.map((f) => (
            <div key={f.label} className="col-span-3 grid grid-cols-subgrid">
              <dt className="text-muted-foreground">{f.label}</dt>
              <dd className="col-span-2 flex min-w-0 items-baseline gap-2">
                {f.badge ? (
                  <StatusBadge tone={f.badge.tone}>{f.badge.text}</StatusBadge>
                ) : null}
                <span className="min-w-0">{f.value}</span>
              </dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Earlier">
        {pane.earlier.length ? (
          <ul className="flex flex-col gap-1.5 text-xs" data-section="earlier">
            {pane.earlier.map((e, n) => (
              <li key={n} className="flex items-center gap-2">
                <span className="font-mono text-muted-foreground">
                  {e.at === null ? NONE : dayTime(e.at, now.getTime())}
                </span>
                <span className="min-w-0 flex-1 truncate">{e.text}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">
            Nothing earlier is recorded.
          </p>
        )}
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto p-0 text-xs text-muted-foreground"
          onClick={onDeploys}
        >
          Deploys →
        </Button>
      </Section>
    </DetailPane>
  );
};
