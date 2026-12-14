import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { defineCommand } from '../../cli/command';
import { CliError } from '../../cli/errors';
import { input } from '../../cli/inputs';
import { run } from '../../services/shell';
import { releaseGroupApps } from '../fly/deploy.logic';

import {
  mergeClaimProblem,
  missingSiteApplies,
  parseApplyList,
  validateItem
} from './apply-list.logic';

const FUNCTIONS = 'tools/cdwr/agent-queue/supabase/functions';

export default defineCommand({
  summary: 'Check the apply list and the Merge line of a PR-ready comment',
  description:
    "Reads a comment body file. Exits 1 when its Merge line says it merges on its own while the Before the merge block has an open step. Parses the apply list and checks every open item against the closed vocabulary, exiting 1 naming the first item that is invalid; a body with no apply list is ok with no items. When the branch changes what one of our own sites produces (its pinned output in the seed lib), the hand-off checklist must also hold that site's production apply, dry run first.",
  danger: 'read',
  history: false,
  inputs: {
    body: input.string({
      prompt: 'Which comment body file?',
      short: 'b',
      description: 'A file holding the comment body',
      flagOnly: true
    })
  },

  async plan(ctx, { body }) {
    const text = (() => {
      try {
        return readFileSync(resolve(ctx.root, body), 'utf8');
      } catch (error) {
        throw new CliError(`failed: ${body}: ${(error as Error).message}`);
      }
    })();
    const claim = mergeClaimProblem(text);
    if (claim) throw new CliError(claim);
    const items = parseApplyList(text);
    const apps = releaseGroupApps(
      JSON.parse(readFileSync(join(ctx.root, 'nx.json'), 'utf8'))
    );
    const diff = await run(
      'git',
      ['diff', '--name-status', 'origin/main...HEAD'],
      { cwd: ctx.root }
    ).catch((error: Error) => {
      throw new CliError(
        `failed: the branch's changes against origin/main: ${error.message}`
      );
    });
    const changes = diff.stdout
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => line.split('\t'));
    const addedFiles = changes
      .filter(([status]) => status === 'A')
      .map((parts) => parts[parts.length - 1] ?? '');
    // Only a modified output asks for an apply: an added one pins a site for
    // the first time, and a removed or moved one changes no site
    const changedFiles = changes
      .filter(([status]) => status === 'M')
      .map((parts) => parts[1] ?? '');
    const [missing] = missingSiteApplies(changedFiles, text);
    if (missing) {
      throw new CliError(
        `site ${missing.tenant}: hand-off missing "${missing.line}" (two items, the dry run first)`
      );
    }
    const checked = items.map((item) => ({
      spec: item.spec,
      kind: item.kind,
      args: item.args,
      afterDeploy: item.afterDeploy,
      why: validateItem(item, {
        apps,
        addedFiles,
        functionExists: (name) =>
          statSync(join(ctx.root, FUNCTIONS, name), {
            throwIfNoEntry: false
          })?.isDirectory() === true
      })
    }));
    const bad = checked.find((item) => item.why !== null);
    if (bad) throw new CliError(`apply list item "${bad.spec}": ${bad.why}`);
    return { steps: [], data: { ok: true, items: checked } };
  },

  async apply(_ctx, data) {
    return {
      summary: `${data.items.length} apply list items, all valid`,
      json: data
    };
  }
});
