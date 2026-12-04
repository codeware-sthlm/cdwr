import { defineCommand } from '../../cli/command';
import { input } from '../../cli/inputs';
import {
  deployImage,
  fly,
  machinesOf,
  pullRequestOf,
  releasesOf
} from '../../services/fly';

import {
  ROLLED_BACK_FROM,
  imageOf,
  parseReleases,
  pickRollback,
  rolledBackFrom,
  shaOf
} from './rollback.logic';

export default defineCommand({
  summary: 'Roll a Fly app back to its previous release image',
  description:
    "Redeploys the previous release's image with the app's live config, which takes 1-3 minutes. Main still holds the change, so the next deploy of the project brings it back. A cms rolled back past a database migration runs old code on the newer schema. GIT_SHA is set empty because a Fly release does not record its commit, so the desk shows no commit for the app until the next deploy.",
  danger: 'mutate',
  confirm: 'always',
  needs: ['fly'],
  inputs: {
    app: input.select<string>({
      prompt: 'Which app?',
      description: 'Fly app name',
      positional: true,
      remember: true,
      choices: async () => {
        const apps = await fly().apps.list();
        return apps
          .map((app) => ({
            value: app.name,
            hint: `${app.status} | ${app.organization.slug}`
          }))
          .sort((a, b) => a.value.localeCompare(b.value));
      }
    })
  },

  async plan(ctx, { app }) {
    const machines = await ctx.ui.task(
      `Reading machines of ${app}`,
      () => machinesOf(app),
      (list) => `${list.length} machine(s) in ${app}`
    );
    const releases = await ctx.ui.task(
      `Reading releases of ${app}`,
      async () => parseReleases(await releasesOf(app)),
      (list) => `${list.length} release(s) of ${app}`
    );
    const { current, previous } = pickRollback(releases, machines.map(imageOf));
    const rolledBack = machines.some((m) => rolledBackFrom(m) !== null);
    if (!previous) {
      throw new Error(
        current
          ? `${app} has no earlier release with another image to roll back to`
          : `${app} runs an image that is not among its listed releases`
      );
    }
    const environment = pullRequestOf(app) ? 'preview' : 'production';
    return {
      steps: [
        {
          label: `Deploy ${previous.image}`,
          detail: `v${previous.version} replaces ${
            current
              ? `v${current.version} (${current.image})`
              : 'the running release'
          }`
        }
      ],
      target: { environment, name: app },
      json: {
        app,
        environment,
        current: current
          ? { version: current.version, image: current.image }
          : null,
        previous: { version: previous.version, image: previous.image },
        rolledBack,
        machines: machines.map((m) => ({
          id: m.id,
          state: m.state,
          image: imageOf(m),
          sha: shaOf(m)
        }))
      },
      data: { app, image: previous.image, from: current?.image ?? 'unknown' }
    };
  },

  async apply(ctx, { app, image, from }) {
    ctx.ui.info(`Deploying ${image} to ${app}`);
    // The marker tells a later dry run the app runs a rollback; the next normal deploy drops it
    await deployImage(app, image, { GIT_SHA: '', [ROLLED_BACK_FROM]: from });
    return {
      summary: `Rolled ${app} back to ${image}`,
      json: { app, image }
    };
  }
});
