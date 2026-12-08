import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Card,
  CardContent,
  CardHeader
} from '@codeware/shared/ui/shadcn/components/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@codeware/shared/ui/shadcn/components/dialog';
import { Input } from '@codeware/shared/ui/shadcn/components/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { cn } from '@codeware/shared/util/ui';
import { type KeyboardEvent, type ReactNode, useState } from 'react';

import { NONE, dayTime, plural } from '../format';
import type { Model } from '../model';
import {
  DEFAULT_LEVEL,
  type GuardLevel,
  OTHER_AREA,
  asLevel,
  capabilityView,
  deskHolds,
  evidenceLines,
  fileHolds,
  globError,
  guardAreaPane,
  guardAreas,
  guardKey,
  hasEvents,
  kernelHolds,
  levelOf,
  reasonError,
  recordLine,
  recordOf
} from '../view/guard';

import { DetailPane, PANE_LIST, PANE_ROW } from './detail-pane';
import { BudgetRows, type HealthActions } from './health';
import { IdLink, Prn } from './links';
import { Nothing } from './states';
import { StatusBadge } from './status-badge';

// The Guard page: what keeps a PR from merging itself, and the few knobs the desk may turn. Its
// sections are cards; the areas are a table, and an area's row opens its pane beside it. Writes go
// through the desk-command function, so without a control token the edit controls are shown disabled.

/** What the page's buttons do; each request resolves to whether the function took it */
export type GuardActions = Pick<HealthActions, 'step' | 'apply'> & {
  holdAdd: (glob: string, reason: string) => Promise<boolean>;
  holdRemove: (glob: string) => Promise<boolean>;
  area: (area: string, level: GuardLevel) => Promise<boolean>;
  /** Sets the area to the suggested level, as the area's own toggle does */
  accept: (s: {
    id: number;
    area: string;
    level: GuardLevel;
  }) => Promise<boolean>;
  decline: (id: number) => Promise<boolean>;
};

const LEVELS: readonly { key: GuardLevel; label: string }[] = [
  { key: 'self-merge', label: 'Self-merge' },
  { key: 'hold', label: 'Hold' }
];

const levelLabel = (level: GuardLevel): string =>
  LEVELS.find((l) => l.key === level)?.label ?? level;

const LevelBadge = ({ level }: { level: GuardLevel }) => (
  <StatusBadge tone={level === 'hold' ? 'warn' : 'ok'}>
    {levelLabel(level)}
  </StatusBadge>
);

type Edit = {
  /** The desk can send: it has a control token and a host to send to */
  can: boolean;
  sending: ReadonlySet<string>;
  notes: ReadonlyMap<string, string>;
};

const when = (iso: string | null, now: Date): string => {
  const t = iso === null ? Number.NaN : Date.parse(iso);
  return Number.isNaN(t) ? '' : dayTime(t, now.getTime());
};

const Code = ({ children }: { children: ReactNode }) => (
  <code className="font-mono text-xs wrap-anywhere">{children}</code>
);

const Globs = ({ globs }: { globs: readonly string[] }) => (
  <span className="text-muted-foreground flex min-w-0 flex-wrap gap-x-2 gap-y-0.5">
    {globs.map((g) => (
      <Code key={g}>{g}</Code>
    ))}
  </span>
);

const Note = ({ text }: { text: string | undefined }) =>
  text ? (
    <small className="text-warn-text text-xs" role="status">
      {text}
    </small>
  ) : null;

const Line = ({ children }: { children: ReactNode }) => (
  <p className="text-muted-foreground text-xs">{children}</p>
);

const ROW =
  'flex items-start justify-between gap-4 border-t py-3 first:border-t-0 first:pt-0';

/** A section of the page: a titled card, and the file or table it is read from */
const GuardCard = ({
  title,
  src,
  children
}: {
  title: string;
  src?: string;
  children: ReactNode;
}) => (
  <Card className="ring-border gap-3 py-3" data-section={title}>
    <CardHeader className="flex items-center gap-2 px-4">
      <h2 className="text-muted-foreground text-xs font-semibold">{title}</h2>
      {src ? (
        <span className="text-muted-foreground ml-auto font-mono text-xs">
          {src}
        </span>
      ) : null}
    </CardHeader>
    <CardContent className="flex flex-col gap-3 px-4 text-sm">
      {children}
    </CardContent>
  </Card>
);

// ---------- The warning ----------

const ConfigError = ({ error }: { error: string }) => (
  <div
    className="guard-config-error bg-warn/12 text-warn-text rounded-lg px-4 py-3 text-sm"
    role="alert"
  >
    <b>{error}.</b> No PR merges on its own until it reads cleanly.
  </div>
);

// ---------- Kernel and hold rules ----------

const Kernel = ({ m }: { m: Model }) => {
  const rules = kernelHolds(m.guard?.holds ?? []);
  return (
    <GuardCard title="KERNEL RULES" src="hold-paths.txt">
      <Line>
        A change to any of these always waits for you. The desk cannot edit
        them.
      </Line>
      {rules.length ? (
        <div className="flex flex-col">
          {rules.map((h) => (
            <div key={h.glob} className={ROW}>
              <div className="flex min-w-0 flex-col gap-0.5">
                <Code>{h.glob}</Code>
                <Line>{h.reason}</Line>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Nothing title={m.guard ? 'no kernel rules' : 'not read'} />
      )}
    </GuardCard>
  );
};

const HoldForm = ({
  edit,
  onAdd
}: {
  edit: Edit;
  onAdd: GuardActions['holdAdd'];
}) => {
  const [glob, setGlob] = useState('');
  const [reason, setReason] = useState('');
  const [asked, setAsked] = useState(false);
  const gError = globError(glob.trim());
  const rError = reasonError(reason);
  const key = guardKey('hold-add');
  const off = !edit.can || edit.sending.has(key);
  const submit = (): void => {
    setAsked(true);
    if (gError || rError) return;
    void onAdd(glob.trim(), reason.trim()).then((ok) => {
      if (!ok) return;
      setGlob('');
      setReason('');
      setAsked(false);
    });
  };
  return (
    <form
      className="guard-add flex flex-col gap-2 pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h3 className="text-muted-foreground text-xs font-semibold">
        Add a hold
      </h3>
      <div className="flex flex-wrap items-start gap-2">
        <Input
          type="text"
          className="w-full sm:w-56"
          aria-label="Glob to hold"
          placeholder="apps/cms/src/**"
          value={glob}
          disabled={off}
          onChange={(e) => setGlob(e.target.value)}
        />
        <Input
          type="text"
          className="min-w-48 flex-1"
          aria-label="Reason for the hold"
          placeholder="Why it waits for you"
          value={reason}
          disabled={off}
          onChange={(e) => setReason(e.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          data-cmd="guard-hold-add"
          disabled={off}
        >
          Add hold
        </Button>
      </div>
      {asked && gError ? <Note text={gError} /> : null}
      {asked && rError ? <Note text={rError} /> : null}
      <Note text={edit.notes.get(key)} />
    </form>
  );
};

const Holds = ({
  m,
  now,
  edit,
  actions
}: {
  m: Model;
  now: Date;
  edit: Edit;
  actions: GuardActions;
}) => {
  const file = fileHolds(m.guard?.holds ?? []);
  const rows = deskHolds(m.guardRows?.holds);
  return (
    <GuardCard title="HOLD RULES" src="hold-paths.txt + guard_holds">
      <Line>
        A change that touches one of these waits for you, whatever its area is
        set to.
      </Line>
      <div className="flex flex-col">
        {file.map((h) => (
          <div key={`file ${h.glob}`} className={ROW}>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2">
                <Code>{h.glob}</Code>
                <StatusBadge tone="muted">file</StatusBadge>
              </span>
              <Line>{h.reason}</Line>
            </div>
          </div>
        ))}
        {rows.map((h) => {
          const key = guardKey('hold-remove', h.glob);
          return (
            <div key={`desk ${h.glob}`} className={ROW}>
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <Code>{h.glob}</Code>
                  <StatusBadge tone="info">desk</StatusBadge>
                </span>
                <Line>{h.reason}</Line>
                <Line>
                  {h.actor}
                  {when(h.at, now) ? ` · ${when(h.at, now)}` : ''}
                </Line>
                <Note text={edit.notes.get(key)} />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-cmd="guard-hold-remove"
                aria-label={`Remove ${h.glob}`}
                disabled={!edit.can || edit.sending.has(key)}
                onClick={() => void actions.holdRemove(h.glob)}
              >
                Remove
              </Button>
            </div>
          );
        })}
      </div>
      {!file.length && !rows.length ? (
        <Nothing
          title={m.guard || m.guardRows ? 'no hold rules' : 'not read'}
        />
      ) : null}
      <HoldForm edit={edit} onAdd={actions.holdAdd} />
    </GuardCard>
  );
};

// ---------- Areas ----------

const AreaLine = ({
  m,
  area,
  globs,
  selected,
  edit,
  onSelect
}: {
  m: Model;
  area: string;
  globs: readonly string[];
  selected: boolean;
  edit: Edit;
  onSelect: (area: string) => void;
}) => {
  const level = levelOf(m.guardRows?.areas, area);
  const record = m.guardRows?.record;
  const suggested = guardAreaPane(m, area)?.suggestions.length;
  const key = (e: KeyboardEvent<HTMLTableRowElement>) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onSelect(area);
    }
  };
  return (
    <TableRow
      id={`guard-row-${area}`}
      tabIndex={0}
      className="cursor-pointer"
      data-area={area}
      data-state={selected ? 'selected' : undefined}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelect(area)}
      onKeyDown={key}
    >
      <TableCell className="whitespace-normal">
        <div className="font-semibold">{area}</div>
        <Globs globs={globs} />
        <Note text={edit.notes.get(guardKey('area', area))} />
      </TableCell>
      <TableCell>
        <span className="flex flex-wrap items-center gap-1.5">
          <LevelBadge level={level} />
          {suggested ? <StatusBadge tone="info">suggested</StatusBadge> : null}
        </span>
      </TableCell>
      <TableCell
        className="text-muted-foreground text-xs max-lg:hidden"
        data-record={record?.length ? area : undefined}
      >
        {record?.length ? recordLine(recordOf(record, area)) : ''}
      </TableCell>
    </TableRow>
  );
};

/**
 * On a table's header and body: the outer cells line up with the card's `px-4` header and text.
 * Below `lg` the last column is hidden, so Level is the last one seen
 */
const CARD_EDGES = '*:*:first:pl-4 *:*:last:pr-4 max-lg:*:*:nth-2:pr-4';

const Areas = ({
  m,
  selected,
  edit,
  onSelect
}: {
  m: Model;
  selected: string | null;
  edit: Edit;
  onSelect: (area: string) => void;
}) => {
  const other = recordOf(m.guardRows?.record, OTHER_AREA);
  return (
    <Card className="ring-border gap-3 py-3" data-section="AREAS">
      <CardHeader className="flex items-center gap-2 px-4">
        <h2 className="text-muted-foreground text-xs font-semibold">AREAS</h2>
        <span className="text-muted-foreground ml-auto font-mono text-xs">
          guard_areas + guard_record
        </span>
      </CardHeader>
      <CardContent className="px-4">
        <Line>
          Self-merge lets the agent merge a PR that touches only that area once
          it is green and reviewed. Hold keeps every PR in it for you.
          Self-merge never releases the file&apos;s holds: a PR that matches a
          kernel or file hold still waits, whatever its area is set to. An area
          with no row defaults to {DEFAULT_LEVEL}. Each area shows what became
          of the agent&apos;s work in it over the last 30 days. Open an area to
          change its level.
        </Line>
      </CardContent>
      <Table label="Areas">
        <TableHeader className={CARD_EDGES}>
          <TableRow>
            <TableHead>Area</TableHead>
            <TableHead>Level</TableHead>
            <TableHead className="max-lg:hidden">Last 30 days</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className={CARD_EDGES}>
          {guardAreas(m).map(({ area, globs }) => (
            <AreaLine
              key={area}
              m={m}
              area={area}
              globs={globs}
              selected={selected === area}
              edit={edit}
              onSelect={onSelect}
            />
          ))}
          {hasEvents(other) ? (
            <TableRow data-area={OTHER_AREA}>
              <TableCell className="whitespace-normal">
                <div className="font-semibold">{OTHER_AREA}</div>
                <Line>a file in none of the areas; it has no level</Line>
              </TableCell>
              <TableCell className="text-muted-foreground">{NONE}</TableCell>
              <TableCell
                className="text-muted-foreground text-xs max-lg:hidden"
                data-record={OTHER_AREA}
              >
                {recordLine(other)}
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
    </Card>
  );
};

// ---------- The area pane ----------

type Ask = { kind: 'accept' | 'decline'; id: number } | null;

type PaneProps = {
  m: Model;
  now: Date;
  area: string;
  actions: GuardActions;
  /** `guardKey`s whose request is in flight */
  sending: ReadonlySet<string>;
  /** `guardKey` -> why the last request failed or was refused */
  notes: ReadonlyMap<string, string>;
  onClose: () => void;
};

/** The pane of an area: its level, globs, 30-day record and open suggestions; Accept and Decline ask first */
export const GuardAreaPane = ({
  m,
  now,
  area,
  actions,
  sending,
  notes,
  onClose
}: PaneProps) => {
  const [ask, setAsk] = useState<Ask>(null);
  const p = guardAreaPane(m, area);
  if (p === null) return null;
  const edit: Edit = { can: m.controls !== null, sending, notes };
  const key = guardKey('area', area);
  const asked =
    ask === null ? null : (p.suggestions.find((s) => s.id === ask.id) ?? null);
  const askedLevel = asked ? asLevel(asked.level) : DEFAULT_LEVEL;
  const confirm = (): void => {
    if (ask === null || asked === null) return;
    setAsk(null);
    if (ask.kind === 'accept')
      void actions.accept({ id: asked.id, area, level: askedLevel });
    else void actions.decline(asked.id);
  };
  return (
    <DetailPane
      label={`Area ${area}`}
      header={<LevelBadge level={p.level} />}
      title={area}
      actions={
        <>
          <span
            className="inline-flex flex-wrap gap-1.5"
            role="group"
            aria-label={`Level of ${area}`}
          >
            {LEVELS.map(({ key: k, label }) => (
              <Button
                key={k}
                type="button"
                size="sm"
                variant={p.level === k ? 'default' : 'outline'}
                aria-pressed={p.level === k}
                disabled={!edit.can || sending.has(key)}
                onClick={() => {
                  if (k !== p.level) void actions.area(area, k);
                }}
              >
                {label}
              </Button>
            ))}
          </span>
          <Note text={notes.get(key)} />
        </>
      }
      onClose={onClose}
    >
      <Card className="ring-border gap-2 py-3" data-section="globs">
        <CardHeader className="px-4">
          <h3 className="text-muted-foreground text-xs font-semibold">Globs</h3>
        </CardHeader>
        <CardContent className="px-4">
          {p.globs.length ? (
            <Globs globs={p.globs} />
          ) : (
            <Nothing title="not read" />
          )}
        </CardContent>
      </Card>
      <Card className="ring-border gap-2 py-3" data-section="record">
        <CardHeader className="px-4">
          <h3 className="text-muted-foreground text-xs font-semibold">
            Last 30 days
          </h3>
        </CardHeader>
        <CardContent className="px-4 text-xs" data-pane-record={area}>
          {p.hasRecord ? recordLine(p.record) : 'not read'}
        </CardContent>
      </Card>
      {p.suggestions.map((s) => {
        const level = asLevel(s.level);
        const accept = guardKey('area', s.area);
        const decline = guardKey('suggest-decline', String(s.id));
        const off = !edit.can || sending.has(accept) || sending.has(decline);
        return (
          <Card
            key={s.id}
            className="ring-border gap-2 py-3"
            data-suggestion={s.id}
          >
            <CardHeader className="flex items-center gap-2 px-4">
              <h3 className="text-muted-foreground text-xs font-semibold">
                Suggested by the agent
              </h3>
              <StatusBadge tone="info">suggested</StatusBadge>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 px-4 text-sm">
              <span>
                {levelLabel(p.level)} → {levelLabel(level)}
              </span>
              {evidenceLines(s.evidence).map((line, i) => (
                <Line key={`${i} ${line}`}>{line}</Line>
              ))}
              {when(s.at, now) ? (
                <Line>the agent · {when(s.at, now)}</Line>
              ) : null}
              <Note text={notes.get(accept)} />
              <Note text={notes.get(decline)} />
              <span className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  data-cmd="guard-suggest-accept"
                  aria-label={`Accept ${levelLabel(level)} for ${s.area}`}
                  disabled={off}
                  onClick={() => setAsk({ kind: 'accept', id: s.id })}
                >
                  Accept
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-cmd="guard-suggest-decline"
                  aria-label={`Decline ${levelLabel(level)} for ${s.area}`}
                  disabled={off}
                  onClick={() => setAsk({ kind: 'decline', id: s.id })}
                >
                  Decline
                </Button>
              </span>
            </CardContent>
          </Card>
        );
      })}
      <Dialog open={asked !== null} onOpenChange={(o) => !o && setAsk(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {ask?.kind === 'decline'
                ? `Decline the suggestion for ${area}?`
                : `Set ${area} to ${levelLabel(askedLevel)}?`}
            </DialogTitle>
            <DialogDescription>
              {ask?.kind === 'decline'
                ? `The agent's suggestion is dropped and ${area} stays at ${levelLabel(p.level)}.`
                : `${area} goes from ${levelLabel(p.level)} to ${levelLabel(askedLevel)}.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              data-confirm="cancel"
              onClick={() => setAsk(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              data-confirm={ask?.kind ?? 'accept'}
              onClick={confirm}
            >
              {ask?.kind === 'decline' ? 'Decline' : 'Accept'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DetailPane>
  );
};

// ---------- Capabilities ----------

const Capabilities = ({ m }: { m: Model }) => {
  const caps = m.guard?.capabilities ?? null;
  const view = caps ? capabilityView(caps) : null;
  return (
    <GuardCard title="CAPABILITIES" src="origin/main">
      {!view ? (
        <Nothing title="not read" />
      ) : (
        <>
          <Line>
            What the agent&apos;s sessions and workflows are granted on main, by
            file. A change that widens any of this waits for you.
          </Line>
          {view.unreadable.length ? (
            <p className="text-warn-text text-xs">
              Not read, so treated as widening: {view.unreadable.join(', ')}
            </p>
          ) : null}
          {view.groups.map((g) => (
            <div key={g.source} className="flex flex-col gap-1.5">
              <h3 className="text-muted-foreground font-mono text-xs font-medium">
                {g.source}
              </h3>
              <div className="flex flex-col">
                {g.lines.map((l, i) => (
                  <div key={`${l.label} ${i}`} className={ROW}>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="flex flex-wrap items-center gap-2">
                        <b>{l.label}</b>
                        {l.credential ? <Line>as {l.credential}</Line> : null}
                      </span>
                      <Globs globs={l.items} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {!view.groups.length && !view.unreadable.length ? (
            <Nothing title="nothing granted" />
          ) : null}
        </>
      )}
    </GuardCard>
  );
};

// ---------- Budgets and caps ----------

const Budgets = ({ m, actions }: { m: Model; actions: GuardActions }) => (
  <GuardCard title="BUDGETS & CAPS">
    <div className="flex flex-col">
      <BudgetRows m={m} a={actions} />
    </div>
    <Line>
      The same limits as on Agent health; a change goes to the host at its next
      tick.
    </Line>
  </GuardCard>
);

// ---------- Held PRs ----------

const Held = ({ m, now }: { m: Model; now: Date }) => {
  const held = [...(m.guard?.held ?? [])].sort((a, b) =>
    (b.at ?? '').localeCompare(a.at ?? '')
  );
  return (
    <GuardCard title="RECENT HELD PRS" src="queue view">
      {held.length ? (
        <div className="flex flex-col">
          {held.map((h) => (
            <div
              key={`${h.ticket} ${h.pr}`}
              className={ROW}
              data-held={h.ticket}
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="flex flex-wrap items-baseline gap-2">
                  <IdLink id={h.ticket} />
                  <Prn n={h.pr} />
                  {h.title ? <span>{h.title}</span> : null}
                </span>
                <Line>{h.reason}</Line>
                {h.widened.length ? (
                  <span className="text-muted-foreground text-xs">
                    widened: <Globs globs={h.widened} />
                  </span>
                ) : null}
              </div>
              <span className="text-muted-foreground flex-none font-mono text-xs">
                {when(h.at, now)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <Nothing title={m.guard ? 'no PR held lately' : 'not read'} />
      )}
    </GuardCard>
  );
};

// ---------- The view ----------

type Props = {
  m: Model;
  now: Date;
  actions: GuardActions;
  /** `guardKey`s whose request is in flight */
  sending: ReadonlySet<string>;
  /** `guardKey` -> why the last request failed or was refused */
  notes: ReadonlyMap<string, string>;
  /** The area whose pane is open */
  area: string | null;
  /** Opens the pane of an area; the pane's own close clears it */
  onSelect: (area: string) => void;
  /** The pane of the selected area; drawn beside the sections, or instead of them on a narrow screen */
  pane: ReactNode | null;
};

export const GuardPage = ({
  m,
  actions,
  sending,
  notes,
  now,
  area,
  onSelect,
  pane
}: Props) => {
  const edit: Edit = { can: m.controls !== null, sending, notes };
  const heads = m.guard ? plural(m.guard.holds.length, 'hold', 'holds') : '';
  return (
    <div className={PANE_ROW}>
      <div
        className={cn(
          PANE_LIST,
          'gap-4',
          // A pane takes the whole page on a screen too narrow to hold both
          pane !== null && 'max-xl:hidden'
        )}
      >
        <div className="flex flex-col gap-0.5">
          <h1 id="guard-title" tabIndex={-1} className="sr-only">
            Guard
          </h1>
          <p className="text-muted-foreground text-xs">
            what keeps a PR from merging itself
            {heads ? ` · ${heads} in the file` : ''}
            {edit.can
              ? ''
              : ' — read-only; editing needs a control token in Settings'}
          </p>
        </div>
        {m.guard?.configError ? (
          <ConfigError error={m.guard.configError} />
        ) : null}
        <Kernel m={m} />
        <Holds m={m} now={now} edit={edit} actions={actions} />
        <Areas m={m} selected={area} edit={edit} onSelect={onSelect} />
        <Budgets m={m} actions={actions} />
        <Capabilities m={m} />
        <Held m={m} now={now} />
      </div>
      {pane}
    </div>
  );
};
