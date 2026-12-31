import { z } from 'zod';

import { defineCommand } from '../../cli/command';
import { CliError } from '../../cli/errors';
import { input } from '../../cli/inputs';
import { CommandError, childEnv, run } from '../../services/shell';
import { getFunction, projectRef } from '../../services/supabase-management';

import {
  FUNCTION_NAME,
  TOKEN_ENV,
  URL_ENV,
  deployArgs,
  errorLine,
  functionDir
} from './supabase-function.logic';

const DEPLOY_TIMEOUT_MS = 5 * 60_000;

/** Folder, project ref and token, checked the same way by the plan and the apply */
function prepare(
  root: string,
  env: NodeJS.ProcessEnv,
  name: string
): { ref: string; token: string } {
  functionDir(root, name);
  const url = env[URL_ENV]?.trim();
  if (!url) throw new CliError(`${URL_ENV} is not set`);
  let ref: string;
  try {
    ref = projectRef(url);
  } catch (error) {
    throw new CliError(
      `${URL_ENV}: ${error instanceof Error ? error.message : 'unusable'}`
    );
  }
  const token = env[TOKEN_ENV]?.trim();
  if (!token) throw new CliError(`${TOKEN_ENV} is not set`);
  return { ref, token };
}

export default defineCommand({
  summary: 'Deploy an agent-queue edge function from the checkout',
  description: `Deploys one folder of tools/cdwr/agent-queue/supabase/functions to the project named by ${URL_ENV} with \`supabase functions deploy --use-api\`, which bundles it on the API side, so no docker is needed. The token is ${TOKEN_ENV} only, in the CLI's environment and never its arguments. The plan reads the live function.`,
  danger: 'mutate',
  confirm: 'always',
  needs: ['supabase'],
  inputs: {
    name: input.string({
      prompt: 'Which function?',
      description:
        'Folder name under tools/cdwr/agent-queue/supabase/functions',
      positional: true,
      schema: z
        .string()
        .regex(FUNCTION_NAME, 'Not a function name')
        .refine((value) => value !== '_shared', '_shared is not a function')
    })
  },

  async plan(ctx, { name }) {
    const { ref, token } = prepare(ctx.root, ctx.env, name);
    const live = await ctx.ui.task(
      `Reading ${name} on ${ref}`,
      () => getFunction(token, ref, name),
      (found) =>
        found
          ? `${name} is at version ${found.version}`
          : `${name} is not deployed`
    );
    return {
      steps: [`Deploy ${name} to ${ref}`],
      target: { environment: 'production', name },
      json: {
        name,
        environment: 'production',
        exists: live !== null,
        version: live?.version ?? null
      },
      data: { name }
    };
  },

  async apply(ctx, { name }) {
    const { ref, token } = prepare(ctx.root, ctx.env, name);
    await ctx.ui.task(
      `Deploying ${name}`,
      async () => {
        try {
          await run('supabase', deployArgs(name, ref), {
            cwd: ctx.root,
            env: childEnv(ctx.env, { [TOKEN_ENV]: token }),
            timeout: DEPLOY_TIMEOUT_MS
          });
        } catch (error) {
          if (error instanceof CommandError) {
            throw new CliError(errorLine(error.stderr));
          }
          throw error;
        }
      },
      () => `${name} deployed`
    );
    // The deploy is done: a failed read after it must not turn it into a refusal
    const live = await getFunction(token, ref, name).catch(() => null);
    return {
      summary: `Deployed ${name}`,
      json: {
        name,
        version: live?.version ?? null,
        outcome: live ? `version ${live.version}` : 'deployed',
        deployedAt: new Date().toISOString()
      }
    };
  }
});
