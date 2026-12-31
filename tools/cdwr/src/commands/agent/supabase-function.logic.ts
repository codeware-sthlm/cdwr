import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';

import { CliError } from '../../cli/errors';

/** The env var holding the project url, which names the project ref */
export const URL_ENV = 'AGENT_SUPABASE_URL';

/** The env var holding the access token; the host passes it explicitly */
export const TOKEN_ENV = 'SUPABASE_ACCESS_TOKEN';

/** A function folder name: lower case, digits and dashes, never a leading `_` */
export const FUNCTION_NAME = /^[a-z0-9][a-z0-9-]*$/;

/** The folder the supabase CLI reads, relative to the repository root */
export const WORKDIR = 'tools/cdwr/agent-queue';

const FUNCTIONS_DIR = `${WORKDIR}/supabase/functions`;

/** The folder of a function in the checkout; throws unless it is a real, non-shared folder */
export function functionDir(root: string, name: string): string {
  if (name === '_shared') throw new CliError('_shared is not a function');
  const dir = join(root, FUNCTIONS_DIR, name);
  if (!existsSync(dir)) throw new CliError(`${name} is not a function folder`);
  const stat = lstatSync(dir);
  if (stat.isSymbolicLink())
    throw new CliError(`functions/${name} is a symlink`);
  if (!stat.isDirectory()) {
    throw new CliError(`${name} is not a function folder`);
  }
  return dir;
}

/** The arguments of the deploy: bundled by the API, so no docker; the gateway does not check the JWT */
export const deployArgs = (name: string, ref: string): string[] => [
  'functions',
  'deploy',
  name,
  '--use-api',
  '--no-verify-jwt',
  `--remote=${ref}`,
  '--workdir',
  WORKDIR,
  '--yes'
];

/**
 * The line that says why the deploy failed: the last one naming an error, else
 * the last non-empty one, since the CLI prints its progress to stderr first.
 * Never the whole output.
 */
export const errorLine = (stderr: string): string => {
  const lines = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return (
    [...lines].reverse().find((line) => /error/i.test(line)) ??
    lines.at(-1) ??
    'no output'
  );
};
