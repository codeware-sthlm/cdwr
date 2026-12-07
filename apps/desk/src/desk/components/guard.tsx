import { useState } from 'react';

import type { GuardSuggestionRow } from '../../supabase';
import { dayTime, plural } from '../format';
import type { Model } from '../model';
import type { GuardArea } from '../types';
import {
  DEFAULT_LEVEL,
  GUARD_AREAS,
  type GuardLevel,
  OTHER_AREA,
  asLevel,
  capabilityView,
  deskHolds,
  evidenceLines,
  fileHolds,
  globError,
  guardKey,
  hasEvents,
  kernelHolds,
  levelOf,
  openSuggestions,
  reasonError,
  recordLine,
  recordOf
} from '../view/guard';

import { CAP_SUB } from './capacity';
import { ChoiceGroup, MINI } from './controls';
import { BudgetRows, Chip, type HealthActions, Section } from './health';
import { IdLink, Prn } from './links';

// The Guard page: what keeps a PR from merging itself, and the few knobs the desk may turn. It fills
// `#guard` in place of the Agent cards. Writes go through the desk-command function, so without a
// control token the edit controls are shown disabled.

/** What the page's buttons do; each request resolves to whether the function took it */
export type GuardActions = Pick<HealthActions, 'step' | 'apply'> & {
  /** Back to Agent */
  agent: () => void;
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

const MUTED = 'text-[color:var(--desk-muted)]';
const MONO = 'font-[family-name:var(--font-mono)] leading-[normal]';
const ROW =
  'pf-row flex items-start justify-between gap-4 border-t border-[color:var(--line)] py-3 first:border-t-0 first:pt-0';
const MAIN = 'pf-main flex min-w-0 flex-col gap-0.5 text-[13px]';
const LINE = `pf-line text-[12px] ${MUTED}`;
const CODE = `pf-mono ${MONO} bg-transparent p-0 text-[12px] font-normal [overflow-wrap:anywhere]`;
const NOTE = 'text-[12px] text-[color:var(--wait)]';
const FIELD =
  'min-h-[var(--tap)] min-w-0 rounded-[var(--r-row)] border border-[color:var(--line)] bg-[color:var(--sunk)] px-2.5 text-[13px] text-[color:var(--fg)] disabled:opacity-50';
const SUB = `pf-sub ${MONO} text-[11px] font-medium tracking-[0.12em] uppercase ${MUTED}`;

const LEVELS: readonly { key: GuardLevel; label: string }[] = [
  { key: 'self-merge', label: 'Self-merge' },
  { key: 'hold', label: 'Hold' }
];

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

const Globs = ({ globs }: { globs: readonly string[] }) => (
  <span className="flex min-w-0 flex-wrap gap-x-2 gap-y-0.5">
    {globs.map((g) => (
      <code key={g} className={`${CODE} ${MUTED}`}>
        {g}
      </code>
    ))}
  </span>
);

const Note = ({ text }: { text: string | undefined }) =>
  text ? (
    <small className={NOTE} role="status">
      {text}
    </small>
  ) : null;

// ---------- The warning ----------

const ConfigError = ({ error }: { error: string }) => (
  <div
    className="guard-config-error rounded-[10px] bg-[color:var(--wait-soft)] px-4 py-3 text-[0.9rem] text-[color:var(--wait)]"
    role="alert"
  >
    <b>{error}.</b> No PR merges on its own until it reads cleanly.
  </div>
);

// ---------- Kernel and hold rules ----------

const Kernel = ({ m }: { m: Model }) => {
  const rules = kernelHolds(m.guard?.holds ?? []);
  return (
    <Section label="KERNEL RULES" src="hold-paths.txt">
      <p className={LINE}>
        A change to any of these always waits for you. The desk cannot edit
        them.
      </p>
      {rules.length ? (
        <div className="pf-rows flex flex-col">
          {rules.map((h) => (
            <div key={h.glob} className={ROW}>
              <div className={MAIN}>
                <code className={CODE}>{h.glob}</code>
                <span className={LINE}>{h.reason}</span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className={`cap-sub ${CAP_SUB}`}>
          {m.guard ? 'no kernel rules' : 'not read'}
        </p>
      )}
    </Section>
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
      <h3 className={SUB}>add a hold</h3>
      <div className="flex flex-wrap items-start gap-2">
        <input
          type="text"
          className={`${FIELD} w-[220px] max-[600px]:w-full`}
          aria-label="Glob to hold"
          placeholder="apps/cms/src/**"
          value={glob}
          disabled={off}
          onChange={(e) => setGlob(e.target.value)}
        />
        <input
          type="text"
          className={`${FIELD} flex-1 basis-[220px]`}
          aria-label="Reason for the hold"
          placeholder="Why it waits for you"
          value={reason}
          disabled={off}
          onChange={(e) => setReason(e.target.value)}
        />
        <button
          type="submit"
          className={`pf-mini ${MINI}`}
          data-cmd="guard-hold-add"
          disabled={off}
        >
          Add hold
        </button>
      </div>
      {asked && gError ? <small className={NOTE}>{gError}</small> : null}
      {asked && rError ? <small className={NOTE}>{rError}</small> : null}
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
    <Section label="HOLD RULES" src="hold-paths.txt + guard_holds">
      <p className={LINE}>
        A change that touches one of these waits for you, whatever its area is
        set to.
      </p>
      <div className="pf-rows flex flex-col">
        {file.map((h) => (
          <div key={`file ${h.glob}`} className={ROW}>
            <div className={MAIN}>
              <span className="flex flex-wrap items-center gap-2">
                <code className={CODE}>{h.glob}</code>
                <Chip text="file" tone="muted" />
              </span>
              <span className={LINE}>{h.reason}</span>
            </div>
          </div>
        ))}
        {rows.map((h) => {
          const key = guardKey('hold-remove', h.glob);
          return (
            <div key={`desk ${h.glob}`} className={ROW}>
              <div className={MAIN}>
                <span className="flex flex-wrap items-center gap-2">
                  <code className={CODE}>{h.glob}</code>
                  <Chip text="desk" tone="work" />
                </span>
                <span className={LINE}>{h.reason}</span>
                <span className={LINE}>
                  {h.actor}
                  {when(h.at, now) ? ` · ${when(h.at, now)}` : ''}
                </span>
                <Note text={edit.notes.get(key)} />
              </div>
              <button
                type="button"
                className={`pf-mini ${MINI}`}
                data-cmd="guard-hold-remove"
                aria-label={`Remove ${h.glob}`}
                disabled={!edit.can || edit.sending.has(key)}
                onClick={() => void actions.holdRemove(h.glob)}
              >
                Remove
              </button>
            </div>
          );
        })}
      </div>
      {!file.length && !rows.length ? (
        <p className={`cap-sub ${CAP_SUB}`}>
          {m.guard || m.guardRows ? 'no hold rules' : 'not read'}
        </p>
      ) : null}
      <HoldForm edit={edit} onAdd={actions.holdAdd} />
    </Section>
  );
};

// ---------- Areas ----------

const levelLabel = (level: GuardLevel): string =>
  LEVELS.find((l) => l.key === level)?.label ?? level;

const Suggestion = ({
  m,
  s,
  now,
  edit,
  actions
}: {
  m: Model;
  s: GuardSuggestionRow;
  now: Date;
  edit: Edit;
  actions: GuardActions;
}) => {
  const level = asLevel(s.level);
  // Accept sets the area, so it shares the area toggle's key
  const accept = guardKey('area', s.area);
  const decline = guardKey('suggest-decline', String(s.id));
  const off =
    !edit.can || edit.sending.has(accept) || edit.sending.has(decline);
  return (
    <div className={ROW} data-suggestion={s.id}>
      <div className={MAIN}>
        <span className="flex flex-wrap items-center gap-2">
          <b>{s.area}</b>
          <span>
            {levelLabel(levelOf(m.guardRows?.areas, s.area))} →{' '}
            {levelLabel(level)}
          </span>
          <Chip text="suggested" tone="work" />
        </span>
        {evidenceLines(s.evidence).map((line, i) => (
          <span key={`${i} ${line}`} className={LINE}>
            {line}
          </span>
        ))}
        {when(s.at, now) ? (
          <span className={LINE}>the agent · {when(s.at, now)}</span>
        ) : null}
        <Note text={edit.notes.get(accept)} />
        <Note text={edit.notes.get(decline)} />
      </div>
      <span className="flex flex-none gap-2">
        <button
          type="button"
          className={`pf-mini ${MINI}`}
          data-cmd="guard-suggest-accept"
          aria-label={`Accept ${levelLabel(level)} for ${s.area}`}
          disabled={off}
          onClick={() => void actions.accept({ id: s.id, area: s.area, level })}
        >
          Accept
        </button>
        <button
          type="button"
          className={`pf-mini ${MINI}`}
          data-cmd="guard-suggest-decline"
          aria-label={`Decline ${levelLabel(level)} for ${s.area}`}
          disabled={off}
          onClick={() => void actions.decline(s.id)}
        >
          Decline
        </button>
      </span>
    </div>
  );
};

const Areas = ({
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
  const areas: readonly GuardArea[] =
    m.guard?.areas ?? GUARD_AREAS.map((area) => ({ area, globs: [] }));
  const record = m.guardRows?.record;
  const other = recordOf(record, OTHER_AREA);
  const suggestions = openSuggestions(
    m.guardRows?.suggestions,
    m.guardRows?.areas
  );
  return (
    <Section label="AREAS" src="guard_areas + guard_record">
      <p className={LINE}>
        Self-merge lets the agent merge a PR that touches only that area once it
        is green and reviewed. Hold keeps every PR in it for you. Self-merge
        never releases the file&apos;s holds: a PR that matches a kernel or file
        hold still waits, whatever its area is set to. An area with no row
        defaults to {DEFAULT_LEVEL}. Each area shows what became of the
        agent&apos;s work in it over the last 30 days.
      </p>
      {suggestions.length ? (
        <div className="guard-suggestions flex flex-col gap-1.5">
          <h3 className={SUB}>suggested by the agent</h3>
          <div className="pf-rows flex flex-col">
            {suggestions.map((s) => (
              <Suggestion
                key={s.id}
                m={m}
                s={s}
                now={now}
                edit={edit}
                actions={actions}
              />
            ))}
          </div>
        </div>
      ) : null}
      <div className="pf-rows flex flex-col">
        {areas.map(({ area, globs }) => {
          const level = levelOf(m.guardRows?.areas, area);
          const key = guardKey('area', area);
          return (
            <div key={area} className={ROW} data-area={area}>
              <div className={MAIN}>
                <b>{area}</b>
                <Globs globs={globs} />
                {record?.length ? (
                  <span className={LINE} data-record={area}>
                    {recordLine(recordOf(record, area))}
                  </span>
                ) : null}
                <Note text={edit.notes.get(key)} />
              </div>
              <ChoiceGroup
                label={`Level of ${area}`}
                choices={LEVELS.map(({ key: k, label }) => ({
                  key: k,
                  label,
                  pressed: level === k
                }))}
                disabled={!edit.can || edit.sending.has(key)}
                onPick={(next) => {
                  if (next !== level) void actions.area(area, next);
                }}
              />
            </div>
          );
        })}
        {hasEvents(other) ? (
          <div className={ROW} data-area={OTHER_AREA}>
            <div className={MAIN}>
              <b>{OTHER_AREA}</b>
              <span className={LINE}>
                a file in none of the areas; it has no level
              </span>
              <span className={LINE} data-record={OTHER_AREA}>
                {recordLine(other)}
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </Section>
  );
};

// ---------- Capabilities ----------

const Capabilities = ({ m }: { m: Model }) => {
  const caps = m.guard?.capabilities ?? null;
  const view = caps ? capabilityView(caps) : null;
  return (
    <Section label="CAPABILITIES" src="origin/main">
      {!view ? (
        <p className={`cap-sub ${CAP_SUB}`}>not read</p>
      ) : (
        <>
          <p className={LINE}>
            What the agent&apos;s sessions and workflows are granted on main, by
            file. A change that widens any of this waits for you.
          </p>
          {view.unreadable.length ? (
            <p className={NOTE}>
              Not read, so treated as widening: {view.unreadable.join(', ')}
            </p>
          ) : null}
          {view.groups.map((g) => (
            <div key={g.source} className="pf-cap flex flex-col gap-1.5">
              <h3 className={SUB}>{g.source}</h3>
              <div className="pf-rows flex flex-col">
                {g.lines.map((l, i) => (
                  <div key={`${l.label} ${i}`} className={ROW}>
                    <div className={MAIN}>
                      <span className="flex flex-wrap items-center gap-2">
                        <b>{l.label}</b>
                        {l.credential ? (
                          <span className={LINE}>as {l.credential}</span>
                        ) : null}
                      </span>
                      <Globs globs={l.items} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {!view.groups.length && !view.unreadable.length ? (
            <p className={`cap-sub ${CAP_SUB}`}>nothing granted</p>
          ) : null}
        </>
      )}
    </Section>
  );
};

// ---------- Budgets and caps ----------

const Budgets = ({ m, actions }: { m: Model; actions: GuardActions }) => (
  <Section label="BUDGETS & CAPS">
    <div className="pf-rows flex flex-col">
      <BudgetRows m={m} a={actions} />
    </div>
    <p className={LINE}>
      The same limits as on Agent health; a change goes to the host at its next
      tick.
    </p>
  </Section>
);

// ---------- Held PRs ----------

const Held = ({ m, now }: { m: Model; now: Date }) => {
  const held = [...(m.guard?.held ?? [])].sort((a, b) =>
    (b.at ?? '').localeCompare(a.at ?? '')
  );
  return (
    <Section label="RECENT HELD PRS" src="queue view">
      {held.length ? (
        <div className="pf-rows flex flex-col">
          {held.map((h) => (
            <div key={`${h.ticket} ${h.pr}`} className={ROW}>
              <div className={MAIN}>
                <span className="flex flex-wrap items-baseline gap-2">
                  <IdLink id={h.ticket} />
                  <Prn n={h.pr} />
                  {h.title ? <span>{h.title}</span> : null}
                </span>
                <span className={LINE}>{h.reason}</span>
                {h.widened.length ? (
                  <span className={LINE}>
                    widened: <Globs globs={h.widened} />
                  </span>
                ) : null}
              </div>
              <code className={`${CODE} ${MUTED} flex-none`}>
                {when(h.at, now)}
              </code>
            </div>
          ))}
        </div>
      ) : (
        <p className={`cap-sub ${CAP_SUB}`}>
          {m.guard ? 'no PR held lately' : 'not read'}
        </p>
      )}
    </Section>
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
};

export const GuardPage = ({ m, now, actions, sending, notes }: Props) => {
  const edit: Edit = { can: m.controls !== null, sending, notes };
  const heads = m.guard ? plural(m.guard.holds.length, 'hold', 'holds') : '';
  return (
    <>
      <div className="pf-head flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          className="pf-back min-h-[var(--tap)] px-3.5"
          data-view="agent"
          onClick={actions.agent}
        >
          ‹ Agent
        </button>
        <div className="pf-title mr-auto flex min-w-0 flex-col gap-0.5">
          <h1
            id="guard-title"
            tabIndex={-1}
            className="font-[family-name:var(--font-ui)] text-[22px] leading-[1.2] font-semibold tracking-[0.18em] uppercase focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[color:var(--desk-accent)]"
          >
            Guard
          </h1>
          <span className={`cap-sub ${CAP_SUB}`}>
            what keeps a PR from merging itself
            {heads ? ` · ${heads} in the file` : ''}
            {edit.can
              ? ''
              : ' — read-only; editing needs a control token in Settings'}
          </span>
        </div>
      </div>
      {m.guard?.configError ? (
        <ConfigError error={m.guard.configError} />
      ) : null}
      <div className="pf-grid grid grid-cols-[repeat(auto-fit,minmax(min(580px,100%),1fr))] items-start gap-4">
        <Kernel m={m} />
        <Holds m={m} now={now} edit={edit} actions={actions} />
        <Areas m={m} now={now} edit={edit} actions={actions} />
        <Budgets m={m} actions={actions} />
        <Capabilities m={m} />
        <Held m={m} now={now} />
      </div>
    </>
  );
};
