import { CliError } from '../../cli/errors';

import type { LinearActivityResponse } from './activity.logic';

const readStdin = async (): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
};

/** The Linear GraphQL response piped in on stdin, for the command named in the hint */
export const readLinearResponse = async (
  command: string
): Promise<LinearActivityResponse> => {
  if (process.stdin.isTTY) {
    throw new CliError(
      'Expected a Linear GraphQL response on stdin',
      undefined,
      `Pipe it in: curl … | cdwr agent ${command} --json`
    );
  }
  try {
    return JSON.parse(await readStdin());
  } catch {
    throw new CliError('Stdin is not valid JSON');
  }
};
