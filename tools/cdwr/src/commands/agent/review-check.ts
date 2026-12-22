import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import type { ReviewIndex } from '@codeware/shared/util/agent-review';
import { z } from 'zod';

import { defineCommand } from '../../cli/command';
import { CliError } from '../../cli/errors';
import { input } from '../../cli/inputs';

import { hostId } from './host-id';
import { checkReview, toIndex } from './review-check.logic';

export default defineCommand({
  summary: 'Check a review file and print the reviews row for it',
  description:
    'Reads a review JSON file, checks it against the review schema and prints the reviews row (host, brief, actions, findings, stale, suggestions, own, cost, model) for the telemetry database; with --json that is the result. On an unreadable file or a schema failure it prints one line, failed: <path>: <message>, and exits 1. With --index the stale list, obsolete findings and suggestions outside the index are dropped.',
  danger: 'read',
  history: false,
  inputs: {
    file: input.string({
      prompt: 'Which review file?',
      description: 'The review JSON to check',
      positional: true
    }),
    host: input.string({
      prompt: 'Which host?',
      short: 'H',
      description: 'The host the review ran on; this machine by default',
      optional: true,
      flagOnly: true
    }),
    cost: input.number({
      prompt: 'What did it cost?',
      short: 'c',
      description: 'What the review run cost, in USD',
      optional: true,
      flagOnly: true,
      schema: z.number().nonnegative()
    }),
    model: input.string({
      prompt: 'Which model?',
      short: 'm',
      description: 'The model that wrote the review',
      optional: true,
      flagOnly: true
    }),
    own: input.string({
      prompt: 'Which own_actions file?',
      short: 'o',
      description:
        'What the queue did on its own since the review before, as { since, until, items }; the row gets own null without it, or when it does not parse',
      optional: true,
      flagOnly: true
    }),
    index: input.string({
      prompt: 'Which index file?',
      short: 'I',
      description:
        'The top of the stored sweep as { at, tickets }; the stale list and obsolete findings are dropped, and suggestions keep to those tickets',
      optional: true,
      flagOnly: true
    })
  },

  async plan(ctx, { file, host, cost, model, own, index }) {
    const text = await readFile(resolve(ctx.root, file), 'utf8').catch(
      (error: NodeJS.ErrnoException) => {
        throw new CliError(`failed: ${file}: ${error.message}`);
      }
    );
    // An unreadable own file leaves own null; the review still stands
    const ownText =
      own === undefined
        ? undefined
        : await readFile(resolve(ctx.root, own), 'utf8').catch(() => '');
    // A missing or bad index leaves the review as written; it still stands
    let indexed: ReviewIndex | undefined;
    if (index !== undefined) {
      const indexText = await readFile(resolve(ctx.root, index), 'utf8').catch(
        (error: NodeJS.ErrnoException) => error
      );
      const read =
        typeof indexText === 'string'
          ? toIndex(indexText)
          : ({ ok: false, message: indexText.message } as const);
      if (read.ok) indexed = read.index;
      else ctx.ui.warn(`${index}: ${read.message}, checked without the index`);
    }
    const checked = checkReview(text, {
      host: host ?? hostId(),
      cost,
      model,
      own: ownText,
      index: indexed
    });
    if (!checked.ok) throw new CliError(checked.message);
    return { steps: [], data: checked };
  },

  async apply(_ctx, { row, dropped }) {
    const cut = dropped
      ? `, dropped ${dropped.stale} stale, ${dropped.obsolete} obsolete, ${dropped.suggestions} suggestions`
      : '';
    return {
      summary: `${row.findings.length} findings, ${row.actions.length} actions${row.own ? `, ${row.own.items.length} on its own` : ''}${cut}`,
      // The row goes to the reviews table as it is, so the counts stay out of it
      json: row
    };
  }
});
