// The Chat page's view model: a thread's events grouped into the messages the page draws

import type { ChatEventOf, ChatItem, UnreadableEvent } from '../chat';
import { checkProposal } from '../command-args';
import {
  type ChatFileState,
  type CommandRowLike,
  PENDING_MAX_MS,
  REFUSED_SHOW_MS,
  chatFileKey
} from '../commands';
import { DAY_MS } from '../format';
import type { ChatAct } from '../state';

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

export type ChatPart =
  | { kind: 'text'; id: number; text: string; note: string | undefined }
  | ToolPart
  | { kind: 'draft'; event: ChatEventOf<'ticket-draft'> }
  | { kind: 'command'; event: ChatEventOf<'command-proposal'> }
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

/** The thread's events as messages: one per user text, and one for each run of the agent's events between them. A result joins the tool-use it answers, wherever that sits */
export const chatMessages = (items: readonly ChatItem[]): ChatMessage[] => {
  const messages: ChatMessage[] = [];
  const tools = new Map<string, ToolPart>();
  let agent: Extract<ChatMessage, { from: 'agent' }> | null = null;
  const part = (item: ChatItem, p: ChatPart) => {
    if (agent === null) {
      agent = { from: 'agent', id: item.id, at: item.at, parts: [] };
      messages.push(agent);
    }
    agent.parts.push(p);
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

/** The avatar letters of the desk's one user, whichever device sent the message */
export const OWNER_INITIALS = 'HS';

/** Why a turn stopped, in words; null for none */
export const stopText = (error: string | undefined): string | null =>
  error === undefined
    ? null
    : error === 'cap'
      ? 'Stopped at the monthly chat cap.'
      : `Stopped: ${error}`;
