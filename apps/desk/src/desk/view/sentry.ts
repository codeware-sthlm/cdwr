import type { ChatThreadRow } from '../../supabase';
import type { Model, SentryRow } from '../model';
import type { DeskState } from '../state';

import { askOrResume, cardThreads, namesFirst } from './card-threads';
import type { Press, RowButton } from './needs-buttons';
import { askText } from './reel';
import { labelState } from './waiting';

// A Sentry card's chat threads, found by the card's short id which Ask names first, and its decision buttons. Pure.

/** The reasons a Dismiss carries, as the desk-command function takes them and triage-sentry reads them back */
export const SENTRY_REASONS = ['expected', "won't fix", 'not a bug'] as const;

export type SentryReason = (typeof SENTRY_REASONS)[number];

export type SentryColumn = 'bug' | 'transient' | 'noise';

/** The column a ticket goes in: Bug also holds what is not decided yet, so nothing undecided is folded away */
export const sentryColumn = (v: SentryRow['verdict']): SentryColumn =>
  v === 'transient' || v === 'noise' ? v : 'bug';

/** What a Sentry card offers to decide: a badge in place of the buttons once it is queued, else Fix, Snooze and Dismiss on a bug and Dismiss alone on the rest */
export type SentryButtons = {
  /** `queued` once the ticket is labelled or a Fix is on its way, else the agent label's state; null while it waits for a decision */
  badge: string | null;
  fix: RowButton | null;
  snooze: RowButton | null;
  /** The Dismiss button, which opens the reasons; `press` sends the picked one */
  dismiss:
    | (Omit<RowButton, 'press'> & { press: (reason: SentryReason) => Press })
    | null;
  /** Why the last Snooze, Fix or Dismiss failed or was refused */
  note: string;
};

/** A Sentry card's Fix, Snooze and Dismiss buttons in the states of the desk's controls; none without controls */
export const sentryButtons = (
  r: SentryRow,
  m: Model,
  state: DeskState,
  now: number
): SentryButtons => {
  const c = state.controls;
  const label = labelState(r.id, c, now);
  const queued =
    r.agent !== null
      ? r.agent === 'ready'
        ? 'queued'
        : r.agent
      : label === 'labelling' || label === 'labelled'
        ? 'queued'
        : null;
  const none = { fix: null, snooze: null, dismiss: null, note: '' };
  if (queued !== null) return { badge: queued, ...none };
  if (m.controls === null) return { badge: null, ...none };
  const bug = sentryColumn(r.verdict) === 'bug';
  const sent = m.sentryDismissals.get(r.id);
  const refused = sent?.state === 'refused' ? sent.note : '';
  const note = [
    c.snoozeNotes.get(r.id) ?? '',
    typeof label === 'object' ? label.note : '',
    c.sentryNotes.get(r.id) ?? refused
  ]
    .filter(Boolean)
    .join(' · ');
  const fixPress: Press = { kind: 'label', ticket: r.id };
  const dismissing = c.sentrySending.has(r.id) || sent?.state === 'pending';
  return {
    badge: null,
    fix: bug
      ? {
          label: label === 'confirming' ? 'Confirm fix' : 'Fix',
          press: fixPress,
          disabled: false
        }
      : null,
    snooze: bug
      ? {
          label: 'Snooze',
          press: { kind: 'sentry-snooze', ticket: r.id },
          disabled: c.snoozing.has(r.id),
          title: 'Until Sentry sees it again'
        }
      : null,
    dismiss: {
      label: dismissing
        ? 'dismissing…'
        : sent?.state === 'applied'
          ? 'dismissed'
          : 'Dismiss',
      press: (reason) => ({ kind: 'sentry-dismiss', ticket: r.id, reason }),
      disabled: dismissing || sent?.state === 'applied'
    },
    note
  };
};

/** The Wake button of a snoozed card; null without desk controls */
export const sentryWake = (
  r: SentryRow,
  m: Model,
  state: DeskState
): RowButton | null =>
  m.controls === null
    ? null
    : {
        label: 'Wake',
        press: { kind: 'wake', ticket: r.id },
        disabled: state.controls.snoozing.has(r.id)
      };

/** The id a Sentry card's threads go by: its Sentry short id, or its ticket when it has none */
export const sentryAskId = (r: Pick<SentryRow, 'id' | 'shortId'>): string =>
  r.shortId ?? r.id;

/** What fails, as a Sentry card shows it: the ticket title without its short id */
export const sentryWhat = (r: Pick<SentryRow, 'title' | 'shortId'>): string =>
  r.shortId ? r.title.slice(r.shortId.length + 1).trim() : r.title;

/**
 * A Sentry card's thread count and its Ask: the newest open thread opens when there is one, as on a
 * ticket, else Ask starts a new one about the card's short id. A closed thread is read-only, so it
 * counts but is never resumed.
 */
export const sentryAsk = (
  r: Pick<SentryRow, 'id' | 'shortId' | 'title'>,
  threads: readonly ChatThreadRow[]
): { count: number; press: Press } => {
  const id = sentryAskId(r);
  return {
    count: cardThreads(threads, id).count,
    press: askOrResume(threads, id, {
      kind: 'ask',
      text: askText(id, sentryWhat(r))
    })
  };
};

/**
 * The Sentry ticket a thread title names first, by short id (or its ticket without one); undefined
 * for none. The rows are read only when the title holds something shaped like an id.
 */
export const sentryOfTitle = <R extends Pick<SentryRow, 'id' | 'shortId'>>(
  title: string,
  rows: () => readonly R[]
): R | undefined =>
  /[a-z0-9]-[a-z0-9]/i.test(title)
    ? rows().find((r) => namesFirst(title, sentryAskId(r)))
    : undefined;
