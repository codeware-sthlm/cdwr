import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Input } from '@codeware/shared/ui/shadcn/components/input';
import { type ReactNode, useState } from 'react';

import {
  type DoneSection,
  type PrCommandState,
  doneCommandKey,
  doneCommandStates,
  dropCommandKey,
  dropCommandStates
} from '../commands';
import { dayTime } from '../format';
import type { Model } from '../model';
import { type ApplyItem, parseDeploy } from '../parsers';
import type { DeskState } from '../state';
import type { DeployState } from '../types';
import { stoppedGaps } from '../view/loops';
import { ITEM_MAX, type Press, recoverKey } from '../view/needs-buttons';
import { NOTE_MAX } from '../view/review';

// Drop strikes an open hand-off or Apply list line of a merged ticket, and Done ticks a hand-off line, in the agent's comment, which Håkan cannot edit

/** What the Drop buttons need, built once per pane */
export type DropCtx = {
  state: DeskState;
  now: Date;
  /** The controls are on and a host publishes queue_state */
  can: boolean;
  /** Each line's Drop command, by `dropCommandKey` */
  commands: ReadonlyMap<string, PrCommandState>;
  /** Each hand-off line's Done command, by `doneCommandKey` */
  ticks: ReadonlyMap<string, PrCommandState>;
  /** The newest self-deploy of the host the commands go to; null when it reports none */
  deploy: DeployState | null;
  onDrop: (ticket: string, item: string, note: string) => void;
  onDone: (ticket: string, item: string, section: DoneSection) => void;
  /** The tickets whose apply list stopped: a refused item of one offers Retry apply */
  stopped: ReadonlySet<string>;
  /** Each ticket's Retry apply command, by ticket */
  retries: ReadonlyMap<string, PrCommandState>;
  /** The host a ticket's Retry apply goes to: the one that watches its PR, else the controls' */
  retryHost: (ticket: string) => string | null;
  onPress: (press: Press) => void;
};

export const dropCtx = (
  m: Model,
  state: DeskState,
  now: Date,
  onDrop: DropCtx['onDrop'],
  onDone: DropCtx['onDone'],
  onPress: DropCtx['onPress']
): DropCtx => {
  const host = m.controls?.host ?? state.data.runs?.host ?? null;
  const raw =
    host === null
      ? undefined
      : (state.data.runs?.deploys ?? []).find((d) => d.host === host)?.deploy;
  return {
    state,
    now,
    can: m.controls !== null && state.controls.target !== null,
    commands: dropCommandStates(state.data.deskCommands ?? [], now.getTime()),
    ticks: doneCommandStates(state.data.deskCommands ?? [], now.getTime()),
    deploy: parseDeploy(raw) ?? null,
    onDrop,
    onDone,
    // Not a list the scheduler refuses to retry (an absent `retry`, from an older view, is retryable)
    stopped: new Set(
      stoppedGaps(m)
        .filter((g) => g.retry !== false)
        .map((g) => g.ticket)
    ),
    retries: m.applyRetries,
    retryHost: (ticket) =>
      m.watch.get(ticket)?.host ?? m.controls?.host ?? null,
    onPress
  };
};

/** An Apply list item the scheduler refused: it is never retried */
export const isRefused = (a: ApplyItem): boolean =>
  !a.checked && !a.dropped && (a.outcome?.startsWith('refused') ?? false);

/** What to do by hand for an item the scheduler will not retry */
const byHand = (a: ApplyItem): ReactNode => {
  if (a.kind === 'agent-deploy')
    return <code>cdwr agent deploy --host agent-host</code>;
  if (a.kind === 'nuc-install') return "the host's install";
  if (a.kind === 'restart' && a.args[0])
    return <code>cdwr fly restart {a.args[0]}</code>;
  return <code>{a.spec}</code>;
};

/** The healthy self-deploy since the merge that makes an agent-deploy or nuc-install item moot; null when none */
export const deployedSince = (
  deploy: DeployState | null,
  kind: string,
  completedAt: string | null
): DeployState | null =>
  deploy !== null &&
  (kind === 'agent-deploy' || kind === 'nuc-install') &&
  deploy.phase === 'ok' &&
  completedAt !== null &&
  Date.parse(deploy.at) > Date.parse(completedAt)
    ? deploy
    : null;

/** What a DropControl offers: Drop alone (an Apply list line), Drop and Done (a hand-off of a merged ticket), or Done alone (a step due before the merge) */
export type DropMode = 'drop' | 'handoff' | 'before';

/** What Done on a step due before the merge sets going, told before it is pressed twice */
export const BEFORE_MERGE_WARNING =
  'Ticking this lets the PR merge on its own.';

/** Drop with an optional reason and Done, or where the command stands; nothing without controls */
export const DropControl = ({
  ctx,
  ticket,
  item,
  mode = 'drop'
}: {
  ctx: DropCtx;
  ticket: string;
  item: string;
  mode?: DropMode;
}) => {
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  if (!ctx.can || !item || item.length > ITEM_MAX) return null;
  const canDrop = mode !== 'before';
  const canDone = mode !== 'drop';
  const dropKey = dropCommandKey(ticket, item);
  const section: DoneSection = mode === 'before' ? 'before' : 'handoff';
  const doneKey = doneCommandKey(ticket, item, section);
  const dropSent = ctx.commands.get(dropKey);
  const doneSent = ctx.ticks.get(doneKey);
  const c = ctx.state.controls;
  const dropBusy = c.dropSending.has(dropKey) || dropSent?.state === 'pending';
  const doneBusy = c.doneSending.has(doneKey) || doneSent?.state === 'pending';
  const dropNote =
    c.dropNotes.get(dropKey) ??
    (dropSent?.state === 'refused' ? dropSent.note : '');
  const doneNote =
    c.doneNotes.get(doneKey) ??
    (doneSent?.state === 'refused' ? doneSent.note : '');
  if (canDrop && dropSent?.state === 'applied')
    return <span className="text-xs text-muted-foreground">dropped</span>;
  if (canDone && doneSent?.state === 'applied')
    return <span className="text-xs text-muted-foreground">done</span>;
  const send = () => {
    setAsking(false);
    ctx.onDone(ticket, item, section);
  };
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      {canDrop ? (
        <>
          <Input
            type="text"
            className="h-8 min-w-0 flex-1 text-base md:h-7 md:text-xs"
            aria-label={`Reason for dropping ${item}`}
            placeholder="Why (optional)"
            maxLength={NOTE_MAX}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-drop={ticket}
            aria-label={`Drop ${item}`}
            disabled={dropBusy || doneBusy}
            onClick={() => ctx.onDrop(ticket, item, reason)}
          >
            {dropBusy ? 'Dropping…' : 'Drop'}
          </Button>
          {dropNote ? (
            <span className="text-xs text-muted-foreground">{dropNote}</span>
          ) : null}
        </>
      ) : null}
      {canDone ? (
        <>
          {mode === 'before' && asking ? (
            <>
              <span
                className="text-xs text-muted-foreground"
                data-done-warning=""
              >
                {BEFORE_MERGE_WARNING}
              </span>
              <Button
                type="button"
                size="sm"
                data-done={ticket}
                aria-label={`Confirm done ${item}`}
                disabled={doneBusy}
                onClick={send}
              >
                Confirm
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAsking(false)}
              >
                Cancel
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-done={ticket}
              aria-label={`Done ${item}`}
              disabled={dropBusy || doneBusy}
              onClick={mode === 'before' ? () => setAsking(true) : send}
            >
              {doneBusy ? 'Ticking…' : 'Done'}
            </Button>
          )}
          {doneNote ? (
            <span className="text-xs text-muted-foreground">{doneNote}</span>
          ) : null}
        </>
      ) : null}
    </span>
  );
};

/**
 * What follows an open Apply list item: the hint for a refused one, the deploy that made a
 * deploy item moot, and Drop when `droppable` (the ticket is Done). Nothing for a ticked or dropped item.
 */
export const ApplyExtras = ({
  ctx,
  a,
  ticket,
  completedAt,
  droppable
}: {
  ctx: DropCtx;
  a: ApplyItem;
  ticket: string;
  completedAt: string | null;
  droppable: boolean;
}) => {
  if (a.checked || a.dropped) return null;
  const since = deployedSince(ctx.deploy, a.kind, completedAt);
  // A refused item of a stopped list is retried by running the list again from it
  const host = ctx.retryHost(ticket);
  const canRetry =
    isRefused(a) && ctx.can && ctx.stopped.has(ticket) && host !== null;
  const retryKey = recoverKey('retry', ticket);
  const retrySent = ctx.retries.get(ticket);
  const retryBusy =
    ctx.state.controls.recoverSending.has(retryKey) ||
    retrySent?.state === 'pending';
  const retryNote =
    ctx.state.controls.recoverNotes.get(retryKey) ??
    (retrySent?.state === 'refused' ? retrySent.note : '');
  return (
    <>
      {isRefused(a) ? (
        <span className="text-xs text-muted-foreground" data-refused-hint="">
          {canRetry
            ? 'Retry apply runs the list again from this item; or drop it, or do it by hand: '
            : 'Refused items are never retried: drop it, or do it by hand: '}
          {byHand(a)}
        </span>
      ) : null}
      {canRetry && host !== null ? (
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-retry-apply={ticket}
            aria-label={`Retry apply ${ticket}`}
            disabled={retryBusy}
            onClick={() => ctx.onPress({ kind: 'apply-retry', ticket, host })}
          >
            {retryBusy ? 'Retrying…' : 'Retry apply'}
          </Button>
          {retryNote ? (
            <span className="text-xs text-muted-foreground">{retryNote}</span>
          ) : null}
        </span>
      ) : null}
      {since ? (
        <span className="text-xs text-muted-foreground" data-deployed-since="">
          deployed since: {since.tag} at{' '}
          {dayTime(Date.parse(since.at), ctx.now.getTime())}, safe to drop
        </span>
      ) : null}
      {/* A pending item is still applied from the merge snapshot, so only one with an outcome drops */}
      {droppable && a.outcome ? (
        <DropControl key={a.text} ctx={ctx} ticket={ticket} item={a.text} />
      ) : null}
    </>
  );
};
