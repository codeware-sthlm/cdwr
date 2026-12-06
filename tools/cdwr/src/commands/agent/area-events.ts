import { existsSync, readFileSync } from 'node:fs';

import { z } from 'zod';

import { defineCommand, readOnly } from '../../cli/command';
import { input } from '../../cli/inputs';

import { type AreaTicket, areaHistoryEvents, plural } from './activity.logic';
import { readLinearResponse } from './stdin';

const ticketsSchema = z.record(
  z.string(),
  z.object({
    pr: z.number().nullable().catch(null),
    areas: z.array(z.string()).catch([]),
    at: z.string().optional()
  })
) satisfies z.ZodType<Record<string, AreaTicket>, unknown>;

/** The ticket map, or none when the file is missing or unreadable */
const readTickets = (file: string | undefined): Record<string, AreaTicket> => {
  if (!file || !existsSync(file)) return {};
  try {
    const parsed = ticketsSchema.safeParse(
      JSON.parse(readFileSync(file, 'utf8'))
    );
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
};

export default defineCommand({
  summary: "Reopened and cancelled tickets, from Linear's history",
  description:
    'Reads a Linear GraphQL response (issues with their history) on stdin, as the queue script pipes it in, and the ticket map area-tickets.json, and prints the reopen and cancel events for the area record; --json adds the rows. It never talks to Linear itself.',
  danger: 'read',
  inputs: {
    tickets: input.optional(
      input.string({
        prompt: 'Path to area-tickets.json?',
        short: 't',
        description:
          'The ticket map of merged PRs and areas; left out or unreadable, every event gets the area other',
        flagOnly: true
      }),
      () => true
    )
  },

  async plan(_ctx, { tickets }) {
    const response = await readLinearResponse('area-events');
    return readOnly({ response, areasByTicket: readTickets(tickets) });
  },

  async apply(ctx, { response, areasByTicket }) {
    const rows = areaHistoryEvents(response, areasByTicket, Date.now());

    if (rows.length > 0) {
      ctx.ui.table(
        ['ticket', 'kind', 'areas'],
        rows.map((r) => [r.ticket, r.kind, r.areas.join(', ')])
      );
    }

    return {
      summary: plural(rows.length, 'event'),
      json: { rows }
    };
  }
});
