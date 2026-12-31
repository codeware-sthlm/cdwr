// The Chat page's view model: a thread's events grouped into the messages the page draws

import {
  type ChatEventOf,
  type ChatItem,
  type ChatThread,
  type UnreadableEvent,
  isClosed,
  threadLabels
} from '../chat';
import { type ProposalCheck, checkProposal } from '../command-args';
import {
  type ChatFileState,
  type CommandRowLike,
  PENDING_MAX_MS,
  REFUSED_SHOW_MS,
  chatFileKey
} from '../commands';
import { LINEAR_ISSUE } from '../constants';
import type { Device } from '../device';
import { DAY_MS, plural } from '../format';
import type { SentryRow } from '../model';
import {
  type ChatAct,
  hashOfCinema,
  hashOfDecide,
  hashOfSentry
} from '../state';

import type { NotReadyCard } from './deck';
import { type ReelCard, firstTicket } from './reel';
import { sentryOfTitle } from './sentry';

/** What the agent looked up: a tool-use paired with its tool-result, when that has arrived */
export type ToolPart = {
  kind: 'tool';
  /** The tool-use event's id, or the result's when no tool-use came before it */
  id: number;
  name: string;
  input: unknown;
  /** The input as JSON text, when it was too big to keep as JSON */
  inputText: string | undefined;
  result: { text: string; error: boolean } | null;
};

/** A run of consecutive tool calls in an agent reply */
export type ToolsPart = {
  kind: 'tools';
  /** The first tool's id */
  id: number;
  tools: ToolPart[];
};

export type ChatPart =
  | { kind: 'text'; id: number; text: string; note: string | undefined }
  | ToolsPart
  | { kind: 'draft'; event: ChatEventOf<'ticket-draft'> }
  | { kind: 'command'; event: ChatEventOf<'command-proposal'> }
  | { kind: 'suggestion'; event: ChatEventOf<'label-suggestion'> }
  | { kind: 'edit'; event: ChatEventOf<'ticket-edit'> }
  | { kind: 'end'; event: ChatEventOf<'turn-end'> }
  | { kind: 'unreadable'; event: UnreadableEvent };

export type ChatMessage =
  | {
      from: 'user';
      /** The first event's id, for a key */
      id: number;
      at: string;
      /** The device whose token sent it */
      actor: string | null;
      text: string;
    }
  | { from: 'agent'; id: number; at: string; parts: ChatPart[] };

/** The thread's events as messages: one per user text, and one for each run of the agent's events between them. Consecutive tool calls fold into one part; a result joins the tool-use it answers, wherever that sits */
export const chatMessages = (items: readonly ChatItem[]): ChatMessage[] => {
  const messages: ChatMessage[] = [];
  const tools = new Map<string, ToolPart>();
  let agent: Extract<ChatMessage, { from: 'agent' }> | null = null;
  const part = (
    item: ChatItem,
    p: Exclude<ChatPart, { kind: 'tools' }> | ToolPart
  ) => {
    if (agent === null) {
      agent = { from: 'agent', id: item.id, at: item.at, parts: [] };
      messages.push(agent);
    }
    if (p.kind !== 'tool') {
      agent.parts.push(p);
      return;
    }
    const last = agent.parts.at(-1);
    if (last?.kind === 'tools') last.tools.push(p);
    else agent.parts.push({ kind: 'tools', id: p.id, tools: [p] });
  };
  for (const item of items) {
    switch (item.kind) {
      case 'user-text':
        agent = null;
        messages.push({
          from: 'user',
          id: item.id,
          at: item.at,
          actor: item.actor,
          text: item.body.text
        });
        break;
      case 'agent-text':
        part(item, {
          kind: 'text',
          id: item.id,
          text: item.body.text,
          note: item.body.note
        });
        break;
      case 'tool-use': {
        const tool: ToolPart = {
          kind: 'tool',
          id: item.id,
          name: item.body.name,
          input: item.body.input,
          inputText: item.body.input_text,
          result: null
        };
        tools.set(item.body.id, tool);
        part(item, tool);
        break;
      }
      case 'tool-result': {
        const tool = tools.get(item.body.id);
        const result = { text: item.body.text, error: item.body.error };
        if (tool) tool.result = result;
        else
          part(item, {
            kind: 'tool',
            id: item.id,
            name: 'result',
            input: undefined,
            inputText: undefined,
            result
          });
        break;
      }
      case 'ticket-draft':
        part(item, { kind: 'draft', event: item });
        break;
      case 'command-proposal':
        part(item, { kind: 'command', event: item });
        break;
      case 'label-suggestion':
        part(item, { kind: 'suggestion', event: item });
        break;
      case 'ticket-edit':
        part(item, { kind: 'edit', event: item });
        break;
      case 'turn-end':
        part(item, { kind: 'end', event: item });
        break;
      case 'unreadable':
        part(item, { kind: 'unreadable', event: item });
        break;
    }
  }
  return messages;
};

export type DraftState =
  | { state: 'idle' }
  | { state: 'pending' }
  | { state: 'filed' }
  | { state: 'refused'; note: string };

/**
 * Where a ticket draft stands, from the command rows (any device). This desk's own press counts
 * while the press is in flight, and as a stand-in only while no row for the draft exists: once a
 * row has come, a refused or expired one is not overruled by the press that sent it.
 */
export const draftState = (
  event: number,
  filed: ReadonlyMap<string, ChatFileState>,
  acts: ReadonlyMap<number, ChatAct>
): DraftState => {
  const row = filed.get(chatFileKey(event));
  const act = acts.get(event);
  if (row?.state === 'applied') return { state: 'filed' };
  if (act?.state === 'sending' || row?.state === 'pending')
    return { state: 'pending' };
  if (row?.state === 'refused') return { state: 'refused', note: row.note };
  if (row?.state === 'expired') return { state: 'idle' };
  if (act?.state === 'sent')
    return { state: act.status === 'applied' ? 'filed' : 'pending' };
  if (act?.state === 'refused') return { state: 'refused', note: act.note };
  return { state: 'idle' };
};

/** Where a command proposal stands */
export type ProposalState =
  | { state: 'open' }
  | { state: 'sending' }
  | { state: 'pending' }
  | { state: 'applied'; note: string | null }
  | { state: 'refused'; note: string }
  /** Older than the command rows the desk reads, with none matching it: a send now could repeat one already sent */
  | { state: 'stale' };

/** Whether two parsed JSON values are equal, whatever the order of an object's keys (jsonb reorders them) */
const sameJson = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (Array.isArray(a))
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => sameJson(v, b[i]))
    );
  if (
    typeof a === 'object' &&
    a !== null &&
    typeof b === 'object' &&
    b !== null &&
    !Array.isArray(b)
  ) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every(
        (k) => k in b && sameJson(Reflect.get(a, k), Reflect.get(b, k))
      )
    );
  }
  return false;
};

/**
 * Where a command proposal stands, from the newest command row of its kind and args (and host)
 * created at or after the proposal, so a reload or another device shows it too. This desk's own
 * press counts while in flight, and as a stand-in only until a row arrives. A proposal that is
 * older than the rows the desk reads (a day) and matches none is `stale`.
 */
export const proposalState = (
  proposal: ChatEventOf<'command-proposal'>,
  rows: readonly CommandRowLike[],
  host: string | undefined,
  act: ChatAct | undefined,
  now: number
): ProposalState => {
  const checked = checkProposal(proposal.body.kind, proposal.body.args);
  if (!checked.ok) return { state: 'open' };
  const since = Date.parse(proposal.at);
  let row: CommandRowLike | null = null;
  for (const r of rows)
    if (
      r.kind === checked.kind &&
      (host === undefined || r.host === host) &&
      Date.parse(r.at) >= since &&
      sameJson(r.args, checked.args) &&
      (row === null || r.id > row.id)
    )
      row = r;
  if (row?.status === 'applied') return { state: 'applied', note: row.note };
  if (act?.state === 'sending') return { state: 'sending' };
  const age = now - Date.parse(row?.applied_at ?? row?.at ?? proposal.at);
  if (row?.status === 'pending' && age <= PENDING_MAX_MS)
    return { state: 'pending' };
  if (row?.status === 'refused' && age <= REFUSED_SHOW_MS)
    return { state: 'refused', note: row.note ?? 'refused' };
  if (row === null) {
    if (act?.state === 'sent')
      return act.status === 'applied'
        ? { state: 'applied', note: act.note }
        : { state: 'pending' };
    if (act?.state === 'refused') return { state: 'refused', note: act.note };
  }
  return now - since > DAY_MS ? { state: 'stale' } : { state: 'open' };
};

/**
 * What a production command asks before it goes: the tenant's slug to type and the confirm button's
 * text, as the tenant sheet words them. Restart, rollback and gate act on a tenant's production
 * apps; null for the other proposals and for args the function would refuse.
 */
export const proposalConfirm = (
  check: ProposalCheck
): { slug: string; text: string } | null => {
  if (!check.ok) return null;
  const { kind, args } = check;
  if (kind !== 'restart' && kind !== 'rollback' && kind !== 'gate') return null;
  if (!('tenant' in args)) return null;
  const text =
    'app' in args
      ? `${kind === 'restart' ? 'Restart' : 'Revert'} ${args.app}`
      : 'action' in args && args.action === 'close'
        ? 'Close site'
        : 'Open site';
  return { slug: args.tenant, text };
};

/** A tool's name as shown: `mcp__<server>__<name>` is just `<name>` */
export const toolName = (name: string): string => {
  const match = /^mcp__.+?__(.+)$/.exec(name);
  return match?.[1] ?? name;
};

const SUMMARY_NAMES = 3;

/** One line for a group of tool calls, and how many of them failed */
export const toolsSummary = (
  tools: readonly ToolPart[]
): { label: string; failed: number } => {
  const names = [...new Set(tools.map((t) => toolName(t.name)))];
  const shown = names.slice(0, SUMMARY_NAMES).join(', ');
  const rest = names.length - SUMMARY_NAMES;
  return {
    label: `${plural(tools.length, 'tool call', 'tool calls')} · ${shown}${rest > 0 ? ` +${rest}` : ''}`,
    failed: tools.filter((t) => t.result?.error === true).length
  };
};

/** A thread whose newest event is older than this has probably lost its turn */
export const STALE_TURN_MS = 10 * 60_000;

export type TurnState =
  | { state: 'idle' }
  | {
      state: 'working' | 'stale';
      /** What the running tool does, such as `Reading chat.ts`; null with no tool running */
      tool: string | null;
      /** Minutes since the newest event; 0 unless stale */
      minutes: number;
    };

const basename = (path: string): string => path.split('/').at(-1) ?? path;

const activity = (name: string, input: unknown): string => {
  if (
    name === 'Read' &&
    typeof input === 'object' &&
    input !== null &&
    'file_path' in input &&
    typeof input.file_path === 'string'
  )
    return `Reading ${basename(input.file_path)}`;
  return `Running ${toolName(name)}`;
};

/** Whether the agent is on a turn: the newest user text has no turn-end after it. A turn with no event for 10 minutes is stale, running tool or not */
export const turnState = (
  items: readonly ChatItem[],
  closed: boolean,
  now: number
): TurnState => {
  if (closed) return { state: 'idle' };
  let asked = 0;
  let answered = 0;
  let newest = 0;
  const finished = new Set<string>();
  for (const item of items) {
    newest = Math.max(newest, Date.parse(item.at) || 0);
    if (item.kind === 'user-text') asked = Math.max(asked, item.id);
    else if (item.kind === 'turn-end')
      answered = Math.max(answered, item.body.upto);
    else if (item.kind === 'tool-result') finished.add(item.body.id);
  }
  if (asked === 0 || asked <= answered) return { state: 'idle' };
  let running: ChatEventOf<'tool-use'> | null = null;
  for (const item of items)
    if (
      item.kind === 'tool-use' &&
      item.id > asked &&
      !finished.has(item.body.id)
    )
      running = item;
  const tool =
    running === null ? null : activity(running.body.name, running.body.input);
  const age = now - newest;
  return age > STALE_TURN_MS
    ? { state: 'stale', tool, minutes: Math.floor(age / 60_000) }
    : { state: 'working', tool, minutes: 0 };
};

/** Which threads the list shows: open, closed or both, and those carrying any of the labels (all of them with none chosen) */
export type ThreadFilter = {
  status: 'open' | 'closed' | 'all';
  labels: readonly string[];
};

/** The threads that pass the filter and whose title holds `text`, in the order given */
export const filterThreads = (
  threads: readonly ChatThread[],
  filter: ThreadFilter,
  text: string
): ChatThread[] => {
  const q = text.trim().toLowerCase();
  return threads.filter(
    (t) =>
      (filter.status === 'all' ||
        (filter.status === 'closed') === isClosed(t)) &&
      (filter.labels.length === 0 ||
        threadLabels(t).some((l) => filter.labels.includes(l))) &&
      (q === '' || t.title.toLowerCase().includes(q))
  );
};

/** The labels in use on the threads, sorted, one each */
export const usedLabels = (threads: readonly ChatThread[]): string[] =>
  [...new Set(threads.flatMap((t) => threadLabels(t)))].sort();

/** The labels of a suggestion still to offer: those the thread does not carry yet; empty once it carries them all */
export const suggestedLabels = (
  suggested: readonly string[],
  current: readonly string[]
): string[] => suggested.filter((l) => !current.includes(l));

/** The avatar letters of the desk's one user, whichever device sent the message */
export const OWNER_INITIALS = 'HS';

/** A link from a thread to the item it is about */
export type ChatSource = { label: string; href: string };

/**
 * Where the first ticket in a thread's title lives on the desk: its Cinema card (desktop only), its
 * card in the Not ready deck (phone only), the Sentry card it is about (desktop only, by the card's
 * short id, or its ticket when it has none), else Linear for a COD ticket or the ticket of a Sentry
 * issue, open or closed; null when the title names none. The reel and the deck are read only once a
 * ticket is named, and only on the device that has the page; the Sentry tickets only when the title
 * holds something shaped like an id.
 */
export const chatSource = (
  title: string,
  reel: () => readonly Pick<ReelCard, 'ticket'>[],
  deck: () => readonly Pick<NotReadyCard, 'ticket'>[],
  device: Device,
  sentry: SentryLookup = { open: () => [], closed: () => [] }
): ChatSource | null => {
  const linear = (ticket: string) => ({
    label: 'Open in Linear',
    href: `${LINEAR_ISSUE}${ticket}`
  });
  const ticket = firstTicket(title);
  if (ticket !== null) {
    if (device === 'desktop' && reel().some((c) => c.ticket === ticket))
      return { label: 'Open card', href: `#${hashOfCinema(ticket)}` };
    if (device === 'phone' && deck().some((c) => c.ticket === ticket))
      return { label: 'Open in Decide', href: `#${hashOfDecide(ticket)}` };
  }
  // The Sentry page is desktop only; elsewhere, and once closed, the ticket is in Linear
  const card = sentryOfTitle(title, sentry.open);
  if (card)
    return device === 'desktop'
      ? { label: 'Open card', href: `#${hashOfSentry(card.id)}` }
      : linear(card.id);
  const closed = sentryOfTitle(title, sentry.closed);
  if (closed) return linear(closed.id);
  // only the workspace's own key is a Linear issue; `CMS-30` or `node-22` is not
  return ticket !== null && /^COD-\d+$/i.test(ticket) ? linear(ticket) : null;
};

/** The open Sentry tickets, on the board, and the closed ones that name a Sentry issue */
export type SentryLookup = {
  open: () => readonly Pick<SentryRow, 'id' | 'shortId'>[];
  closed: () => readonly Pick<SentryRow, 'id' | 'shortId'>[];
};

/** Why a turn stopped, in words; null for none */
export const stopText = (error: string | undefined): string | null =>
  error === undefined
    ? null
    : error === 'held'
      ? "Held: the plan's usage window is at its threshold. Answered with your next message."
      : error === 'cap'
        ? 'Stopped at the monthly chat cap.'
        : `Stopped: ${error}`;
