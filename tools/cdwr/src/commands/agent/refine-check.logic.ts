import {
  type IndexRow,
  type RefineProposal,
  indexRowsSchema,
  refineFileSchema,
  refineTicketsSchema,
  toIndex,
  toProposals
} from '@codeware/shared/util/agent-review';
import type { z } from 'zod';

import { findSecret } from './secret-text';

/** The refinements table row the desk reads; `id` and `at` are the database's */
export interface RefinementRow {
  host: string;
  /** The tickets the run read in depth, in the order it wrote them */
  read: string[];
  proposals: RefineProposal[];
  /** How many open tickets the index covers */
  tickets: number;
  cost: number | null;
  model: string | null;
}

export type RefineCheck =
  | { ok: true; refinement: RefinementRow; index: IndexRow[] }
  | { ok: false; message: string };

type Parsed<T> = { ok: true; data: T } | { ok: false; message: string };

/** Parses text against a schema; a failure is one line, with `label` after `failed: ` */
const parseWith = <T>(
  schema: z.ZodType<T>,
  text: string,
  label: string
): Parsed<T> => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      message:
        `failed: ${label}not JSON: ${error instanceof Error ? error.message : String(error)}`.split(
          '\n'
        )[0] as string
    };
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, data: parsed.data };
  const issue = parsed.error.issues[0];
  // zod 4 words a missing field as a type mismatch; the line keeps saying "Required"
  const absent =
    issue?.code === 'invalid_type' &&
    issue.path.reduce<unknown>(
      (value, key) =>
        typeof value === 'object' && value !== null
          ? (value as Record<PropertyKey, unknown>)[key]
          : undefined,
      json
    ) === undefined;
  return {
    ok: false,
    message: `failed: ${label}${issue?.path.join('.') || '(root)'}: ${absent ? 'Required' : (issue?.message ?? 'invalid')}`
  };
};

/** Checks a sweep file against the bulk ticket read and the index before it, and builds both rows */
export const checkRefine = (
  text: string,
  inputs: {
    tickets: string;
    previous?: string;
    host: string;
    at: string;
    cost?: number;
    model?: string;
  }
): RefineCheck => {
  const file = parseWith(refineFileSchema, text, '');
  if (!file.ok) return file;
  // The refinements table is readable with the desk's public key, so nothing secret may reach it
  const secret = findSecret(file.data);
  if (secret !== null) {
    return { ok: false, message: `failed: secret-like text in ${secret}` };
  }
  const tickets = parseWith(refineTicketsSchema, inputs.tickets, 'tickets: ');
  if (!tickets.ok) return tickets;
  const previous: Parsed<IndexRow[]> =
    inputs.previous === undefined
      ? { ok: true, data: [] }
      : parseWith(indexRowsSchema, inputs.previous, 'previous: ');
  if (!previous.ok) return previous;
  const rows = {
    refinement: {
      host: inputs.host,
      read: file.data.read.map((r) => r.ticket),
      proposals: toProposals(file.data),
      tickets: tickets.data.length,
      cost: inputs.cost ?? null,
      model: inputs.model ?? null
    },
    index: toIndex({
      tickets: tickets.data,
      read: file.data.read,
      previous: previous.data,
      at: inputs.at
    })
  };
  // Titles, flags and evidence carried from the previous rows reach the same public tables
  const rowSecret = findSecret(rows);
  if (rowSecret !== null) {
    return { ok: false, message: `failed: secret-like text in ${rowSecret}` };
  }
  return { ok: true, ...rows };
};
