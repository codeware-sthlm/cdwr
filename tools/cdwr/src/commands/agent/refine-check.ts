import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { z } from 'zod';

import { defineCommand } from '../../cli/command';
import { CliError } from '../../cli/errors';
import { input } from '../../cli/inputs';

import { hostId } from './host-id';
import { checkRefine } from './refine-check.logic';

export default defineCommand({
  summary: 'Check a refine sweep file and print the refinement and index rows',
  description:
    'Reads a refine sweep JSON file and the bulk ticket read, checks both against the refine schemas and prints the refinements row (host, read, proposals, tickets, cost, model) and one ticket_index row per open ticket; with --json that is the result. Pass the current ticket_index rows with --previous, so a ticket not read keeps its judged parts. On an unreadable file or a schema failure it prints one line, failed: <path>: <message>, and exits 1.',
  danger: 'read',
  history: false,
  inputs: {
    file: input.string({
      prompt: 'Which sweep file?',
      description: 'The refine sweep JSON to check',
      positional: true
    }),
    tickets: input.string({
      prompt: 'Which tickets file?',
      short: 't',
      description: 'The bulk read of every open ticket',
      flagOnly: true
    }),
    previous: input.string({
      prompt: 'Which index file?',
      short: 'p',
      description:
        'The current ticket_index rows; without it this is a first run',
      optional: true,
      flagOnly: true
    }),
    host: input.string({
      prompt: 'Which host?',
      short: 'H',
      description: 'The host the sweep ran on; this machine by default',
      optional: true,
      flagOnly: true
    }),
    cost: input.number({
      prompt: 'What did it cost?',
      short: 'c',
      description: 'What the sweep run cost, in USD',
      optional: true,
      flagOnly: true,
      schema: z.number().nonnegative()
    }),
    model: input.string({
      prompt: 'Which model?',
      short: 'm',
      description: 'The model that wrote the sweep',
      optional: true,
      flagOnly: true
    })
  },

  async plan(ctx, { file, tickets, previous, host, cost, model }) {
    const read = (path: string) =>
      readFile(resolve(ctx.root, path), 'utf8').catch(
        (error: NodeJS.ErrnoException) => {
          throw new CliError(`failed: ${path}: ${error.message}`);
        }
      );
    const checked = checkRefine(await read(file), {
      tickets: await read(tickets),
      // Never silently a first run: an unreadable previous file fails
      previous: previous === undefined ? undefined : await read(previous),
      host: host ?? hostId(),
      at: new Date().toISOString(),
      cost,
      model
    });
    if (!checked.ok) throw new CliError(checked.message);
    return {
      steps: [],
      data: { refinement: checked.refinement, index: checked.index }
    };
  },

  async apply(_ctx, { refinement, index }) {
    return {
      summary: `${index.length} tickets indexed, ${refinement.read.length} read, ${refinement.proposals.length} proposals`,
      json: { refinement, index }
    };
  }
});
