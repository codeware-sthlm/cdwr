import * as core from '@actions/core';
import * as github from '@actions/github';
import { Fly } from '@cdwr/fly-node';
import {
  printGitHubContext,
  reportFailure
} from '@codeware/shared/util/github';
import type {
  PullRequestEvent,
  WebhookEventName
} from '@octokit/webhooks-types';

import { type ActionInputs } from './schemas/action-inputs.schema';
import { ActionOutputsSchema } from './schemas/action-outputs.schema';
import { type ActionOutputs } from './schemas/action-outputs.schema';
import { type BuildingContext, ContextSchema } from './schemas/context.schema';
import { getDeploymentConfig } from './utils/get-deployment-config';
import { resolveTenantSecrets } from './utils/resolve-tenant-secrets';
import { runDeployApps } from './utils/run-deploy-apps';

/**
 * Run fly deployment process
 *
 * @param inputs Deployment options
 * @param throwOnError Whether to throw on error (default: true)
 */
export async function flyDeployment(
  inputs: ActionInputs,
  throwOnError = true
): Promise<ActionOutputs> {
  try {
    core.info('Starting fly deployment process');

    const context: BuildingContext = {};

    const {
      context: { eventName, payload }
    } = github;

    core.startGroup('GitHub context details');
    printGitHubContext();
    core.endGroup();

    core.startGroup('Get deployment configuration');
    const config = getDeploymentConfig(inputs);
    core.endGroup();

    core.startGroup('Initialize Fly client');
    const fly = new Fly({
      token: config.fly.token,
      org: config.fly.org,
      region: config.fly.region,
      logger: {
        info: (msg) => core.info(msg),
        error: (msg, params) => core.error(msg, params),
        traceCLI: config.fly.traceCLI,
        // A production deploy always streams flyctl, so a hung deploy shows what it waits on
        streamToConsole:
          config.fly.consoleLogs || inputs.environment === 'production'
      }
    });

    await fly.isReady('assert');
    core.info('Fly client is ready 🚀');
    core.endGroup();

    core.startGroup('Analyze event');
    context.environment = inputs.environment;
    core.info(`Using environment '${context.environment}'`);

    if (eventName === 'workflow_dispatch') {
      context.action = 'deploy';

      const prNumber = (payload as Partial<PullRequestEvent>)?.number;
      if (prNumber) {
        context.pullRequest = prNumber;
      }
    } else {
      switch (eventName as WebhookEventName) {
        case 'pull_request':
          {
            const { number } = payload as PullRequestEvent;
            context.action = 'deploy';
            context.pullRequest = number;
          }
          break;

        case 'push':
          context.action = 'deploy';
          break;
      }
    }

    // Explicit input wins; workflow_dispatch payloads carry no PR
    if (inputs.prNumber) {
      context.pullRequest = inputs.prNumber;
    }

    if (context.environment === 'preview' && !context.pullRequest) {
      throw new Error(
        'A pull request number is required for preview deployments. ' +
          'Provide the `pr-number` input when the triggering event carries no pull request.'
      );
    }
    core.endGroup();

    ContextSchema.parse(context);

    // Pre-deploy hands over secret names only; the values are read here
    core.startGroup('Read tenant secrets from Infisical');
    const appDetails = await resolveTenantSecrets(
      config.appDetails,
      context.environment,
      config.infisical
    );
    core.endGroup();

    const results: ActionOutputs = {
      environment: context.environment,
      projects: []
    };

    core.startGroup('Deploy affected applications');
    results.projects = await runDeployApps({
      appDetails,
      config,
      environment: context.environment,
      fly,
      gitSha: github.context.sha || undefined,
      imageMap: inputs.images,
      pullRequest: context.pullRequest
    });
    core.endGroup();

    return ActionOutputsSchema.parse(results);
  } catch (error) {
    if (error instanceof Error) {
      // The caller reports a thrown error, so it gets one annotation, not two
      if (throwOnError) {
        throw error;
      }
      reportFailure(error.message);
    }

    return ActionOutputsSchema.parse({
      environment: null,
      projects: []
    });
  }
}
