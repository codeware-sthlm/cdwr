import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle
} from '@codeware/shared/ui/shadcn/components/sheet';
import { cn } from '@codeware/shared/util/ui';
import { ChevronRight, History, Lock, LockOpen, RotateCcw } from 'lucide-react';
import { type ComponentProps, useState } from 'react';

import {
  NO_HOST_TITLE,
  type PlatformApi,
  commandNote,
  passwordPaths
} from '../../tenants/actions';
import { SlugConfirm, useSend } from '../../tenants/confirm';
import { TENANTS_STALE_MIN, type TenantsView } from '../../tenants/status';
import { platformCommandKey } from '../commands';
import { ageText } from '../format';
import type { SentryRow } from '../model';
import type { Motion } from '../view/overview';
import {
  type PhoneTenantAction,
  type PhoneTenantSheet,
  type PlatformLine,
  type PlatformText,
  phonePlatform,
  phoneTenantSheet
} from '../view/phone';
import type { StatusTone } from '../view/queue';

import { Loading, Nothing } from './states';
import { toneDot } from './status-badge';

// The phone's Platform page: one line per app (deploy, health, open Sentry issues), and a bottom sheet per
// line with the commands the Sites pane has: restart, revert and the site gate. Each asks for the slug first.

export const SCHEDULER_LINE = 'The scheduler runs it on its next tick.';

const TEXT_TONE: Record<StatusTone, string> = {
  ok: 'text-muted-foreground',
  info: 'text-info-text',
  warn: 'text-warn-text',
  bad: 'text-bad-text',
  muted: 'text-muted-foreground',
  review: 'text-muted-foreground'
};

const Note = (props: ComponentProps<'span'>) => (
  <span
    {...props}
    className="font-mono text-xs wrap-anywhere text-muted-foreground"
  />
);

const Line = ({ line, onOpen }: { line: PlatformLine; onOpen: () => void }) => (
  <button
    type="button"
    className="flex w-full items-center gap-3 border-t px-4 py-2.5 text-left first:border-t-0"
    data-platform-line={line.key}
    data-state={line.state}
    onClick={onOpen}
  >
    <span className="grid min-w-0 flex-1 gap-0.5">
      <span className="flex min-w-0 items-center gap-2 text-sm">
        <span className={toneDot({ tone: line.tone })} aria-hidden="true" />
        <span className="truncate font-medium">{line.name}</span>
        <span className="text-xs text-muted-foreground">{line.kind}</span>
        <span
          className={cn(
            'ml-auto font-mono text-xs',
            line.sentry > 0 ? 'text-warn-text' : 'text-muted-foreground'
          )}
        >
          {line.sentry} Sentry
        </span>
      </span>
      <span className="flex min-w-0 gap-3 pl-4 text-xs">
        <span className={cn('truncate', TEXT_TONE[line.deploy.tone])}>
          {line.deploy.text}
        </span>
        <span className={cn('truncate font-mono', TEXT_TONE[line.health.tone])}>
          {line.health.text}
        </span>
      </span>
    </span>
    <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
  </button>
);

/** How fresh the facts are, as the Sites page says it */
const Freshness = ({
  tenants
}: {
  tenants: Extract<TenantsView, { kind: 'ready' }>;
}) =>
  tenants.stale ? (
    <p className="text-xs text-warn-text" role="status">
      {tenants.ageMin === null
        ? 'The platform data carries no readable time, so it may be stale'
        : `Last written ${ageText(tenants.ageMin)}, more than ${TENANTS_STALE_MIN} min ago: the NUC may be down`}
    </p>
  ) : (
    <p className="text-xs text-muted-foreground">
      {`Facts from the NUC every 10 min · last written ${ageText(tenants.ageMin ?? 0)}`}
    </p>
  );

const ICON = {
  restart: RotateCcw,
  rollback: History
} as const;

const iconOf = (item: PhoneTenantAction) =>
  item.kind === 'gate'
    ? item.args.action === 'close'
      ? Lock
      : LockOpen
    : ICON[item.kind as keyof typeof ICON];

const StatusLine = ({ text, tone }: PlatformText) => (
  <p className={cn('text-xs', TEXT_TONE[tone])}>{text}</p>
);

/** The sheet of one app: its status, its commands (a confirm step in their place once one is pressed), its Sentry issues */
const TenantSheetBody = ({
  sheet,
  line,
  tenants,
  api
}: {
  sheet: PhoneTenantSheet;
  line: PlatformLine;
  tenants: Extract<TenantsView, { kind: 'ready' }>;
  api: PlatformApi;
}) => {
  const [asking, setAsking] = useState<string | null>(null);
  const { busy, failed, send, clear } = useSend(api);
  const asked = sheet.actions.find((a) => a.id === asking);
  const slug = line.row;
  const gateState = api.commands.get(platformCommandKey('gate', slug));
  const row = [...tenants.tenants, ...(tenants.shared ? [tenants.shared] : [])]
    .map((e) => e.row)
    .find((r) => r.key === slug);
  return (
    <div className="grid gap-4 overflow-y-auto" data-platform-sheet={sheet.key}>
      <div className="grid gap-1">
        <div className="flex items-center gap-2">
          <span className={toneDot({ tone: sheet.tone })} aria-hidden="true" />
          <SheetTitle>{sheet.title}</SheetTitle>
          <span className="ml-auto font-mono text-xs text-muted-foreground">
            {sheet.app}
          </span>
        </div>
        <SheetDescription className="sr-only">
          Status and commands of {sheet.app}
        </SheetDescription>
        <StatusLine {...line.deploy} />
        <StatusLine {...line.health} />
        <p
          className={cn(
            'text-xs',
            line.sentry > 0 ? 'text-warn-text' : 'text-muted-foreground'
          )}
        >
          {sheet.status[2]}
        </p>
      </div>
      {asked ? (
        <SlugConfirm
          key={asked.id}
          className="grid gap-2"
          id="platform-confirm"
          slug={slug}
          text={asked.text}
          explain={[...(asked.explain ?? []), SCHEDULER_LINE]}
          danger={asked.danger}
          onConfirm={() => {
            setAsking(null);
            send(asked.key, asked.kind, asked.args);
          }}
          onCancel={() => setAsking(null)}
        />
      ) : (
        <div className="grid gap-2">
          {sheet.actions.map((item) => {
            const state = api.commands.get(item.key);
            const sending = busy === item.key || state?.state === 'pending';
            const Icon = iconOf(item);
            const note = commandNote(state, failed[item.key]);
            return (
              <div key={item.id} className="grid gap-1">
                <Button
                  variant="outline"
                  className={cn(
                    'w-full justify-start',
                    item.danger && 'border-bad text-bad-text'
                  )}
                  data-platform={item.id}
                  disabled={api.host === null || !api.can || sending}
                  title={api.host === null ? NO_HOST_TITLE : undefined}
                  onClick={() => {
                    setAsking(item.id);
                    clear(item.key);
                  }}
                >
                  <Icon data-icon="inline-start" />
                  {sending ? `${item.text}…` : item.text}
                </Button>
                {note ? (
                  <Note data-platform-status={item.key}>{note}</Note>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      {gateState?.state === 'applied' && gateState.action === 'close' && row ? (
        <div className="grid gap-0.5" data-platform-password>
          <Note>The password is in Infisical:</Note>
          {passwordPaths(slug, row.apps).map((path) => (
            <Note key={path}>{path}</Note>
          ))}
        </div>
      ) : null}
      {sheet.issues.length ? (
        <div className="grid gap-1 text-xs">
          <span className="font-medium">Open Sentry issues</span>
          {sheet.issues.map((s) => (
            <a
              key={s.id}
              href={s.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-muted-foreground underline-offset-2 hover:underline"
            >
              {[s.shortId, s.title].filter(Boolean).join(' ')}
            </a>
          ))}
        </div>
      ) : null}
      {sheet.actions.length ? (
        <p className="text-xs text-muted-foreground">
          Each action asks you to confirm first.
        </p>
      ) : null}
    </div>
  );
};

/** The Platform page: one line per app, down first, and the sheet of the tapped line */
export const PlatformPage = ({
  tenants,
  motions,
  sentry,
  api
}: {
  tenants: TenantsView;
  motions: readonly Motion[];
  sentry: readonly SentryRow[];
  api: PlatformApi;
}) => {
  const [open, setOpen] = useState<string | null>(null);
  const page = phonePlatform(tenants, motions, sentry);
  if (page.kind === 'loading') return <Loading />;
  if (page.kind === 'empty' || tenants.kind !== 'ready')
    return <Nothing title="No apps read yet" />;
  // `page` is ready exactly when `tenants` is
  if (page.kind !== 'ready') return null;
  const sheet =
    open === null ? null : phoneTenantSheet(tenants, open, sentry, motions);
  const line = page.lines.find((l) => l.key === open);
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="platform-page">
      <p className="text-xs text-muted-foreground" data-platform-healthy>
        {page.healthy} of {page.total} healthy
      </p>
      <Card className="gap-0 py-0">
        {page.lines.map((l) => (
          <Line key={l.key} line={l} onOpen={() => setOpen(l.key)} />
        ))}
      </Card>
      <Freshness tenants={tenants} />
      <p className="text-xs text-muted-foreground">
        One line per app: deploy, health, open Sentry issues. Tap a line for
        restart, rollback and the gate.
      </p>
      <Sheet
        open={sheet !== null && line !== undefined}
        onOpenChange={(next) => !next && setOpen(null)}
      >
        <SheetContent
          side="bottom"
          className="max-h-dvh gap-4 rounded-t-2xl p-4 pb-8"
        >
          {sheet && line ? (
            <TenantSheetBody
              key={sheet.key}
              sheet={sheet}
              line={line}
              tenants={tenants}
              api={api}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
};
