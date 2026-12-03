import type { TargetConfiguration } from '@nx/devkit';
import type { RunCommandsOptions } from 'nx/src/executors/run-commands/run-commands.impl';

import type { PayloadTarget } from './definitions';

/**
 * Create Payload targets for a project
 *
 * @param args - arguments
 * @returns The payload targets
 */
export function createPayloadTargets(args: {
  isGraphQLDisabled?: boolean;
  projectRoot: string;
  configFile: string;
}): Record<PayloadTarget, TargetConfiguration> {
  const { isGraphQLDisabled, projectRoot, configFile } = args;

  return {
    gen: {
      metadata: {
        description:
          'Generate types and GraphQL schema (if enabled) from the Payload configuration',
        technologies: ['node']
      },
      executor: 'nx:run-commands',
      inputs: [`{projectRoot}/${configFile}`],
      options: {
        commands: isGraphQLDisabled
          ? ['npx payload generate:types']
          : [
              'npx payload generate:types',
              'npx payload-graphql generate:schema'
            ],
        cwd: projectRoot,
        env: { PAYLOAD_CONFIG_PATH: configFile },
        parallel: false
      } satisfies Partial<RunCommandsOptions>
    },
    payload: {
      metadata: {
        description: 'Run a native Payload command',
        technologies: ['node']
      },
      executor: 'nx:run-commands',
      options: {
        command: 'npx payload',
        forwardAllArgs: true,
        cwd: projectRoot,
        env: { PAYLOAD_CONFIG_PATH: configFile }
      } satisfies Partial<RunCommandsOptions>
    },
    'payload-graphql': {
      metadata: {
        description: 'Run a native Payload GraphQL command',
        technologies: ['node']
      },
      executor: 'nx:run-commands',
      options: {
        command: 'npx payload-graphql',
        forwardAllArgs: true,
        cwd: projectRoot,
        env: { PAYLOAD_CONFIG_PATH: configFile }
      } satisfies Partial<RunCommandsOptions>
    }
  };
}
