import {
  type GeneratorCallback,
  NX_VERSION,
  type Tree,
  detectPackageManager,
  ensurePackage,
  formatFiles,
  runTasksInSerial
} from '@nx/devkit';

import { initGenerator as payloadInitGenerator } from '../init/init';

import { addCssModuleDeclaration } from './libs/add-css-module-declaration';
import { addPathAlias } from './libs/add-path-alias';
import { createApplicationFiles } from './libs/create-application-files';
import { disableLegacyLinting } from './libs/disable-legacy-linting';
import { ensureProjectTargets } from './libs/ensure-project-targets';
import { fixNextJsBuildOutput } from './libs/fix-nextjs-build-output';
import { normalizeOptions } from './libs/normalize-options';
import { updateEslintConfig } from './libs/update-eslint-config';
import type { AppGeneratorSchema } from './schema';

/**
 * Create a Payload application.
 */
export async function applicationGenerator(
  host: Tree,
  schema: AppGeneratorSchema
): Promise<GeneratorCallback> {
  return applicationGeneratorInternal(host, { addPlugin: false, ...schema });
}

/**
 * @internal
 * Defined as 'application' factory function in `generators.json`
 */
export async function applicationGeneratorInternal(
  host: Tree,
  schema: AppGeneratorSchema
): Promise<GeneratorCallback> {
  const tasks: Array<GeneratorCallback> = [];

  const options = normalizeOptions(host, schema);

  // Initialize Payload support
  const payloadTask = await payloadInitGenerator(host, {
    ...options,
    skipFormat: true
  });
  tasks.push(payloadTask);

  // An optional peer, so a workspace on an older nx than npm's newest can
  // install the plugin; loaded at the workspace's own nx version
  const { applicationGenerator: nextApplicationGenerator } = ensurePackage<
    typeof import('@nx/next')
  >('@nx/next', NX_VERSION);

  // Use Nx next plugin to scaffold a template application.
  // The generator will also setup inference for nextjs plugin
  // and the plugins itself depends on.
  const nextAppTask = await nextApplicationGenerator(host, {
    ...options,
    skipFormat: true,
    // Workaround to prevent next generator from overriding opinionated Next v15.
    // For some reason this only happens when pnpm is used?
    // This should be removed when Next v16 is fully supported.
    ...{ keepExistingVersions: detectPackageManager() === 'pnpm' }
  });
  tasks.push(nextAppTask);

  // Create application files from template folder
  createApplicationFiles(host, options);

  // Application
  ensureProjectTargets(host, options);
  addCssModuleDeclaration(host, options);
  updateEslintConfig(host, options);

  // Problems with legacy apps that probably is Nx related,
  // but are minors since legacy apps are not recommended by this plugin
  disableLegacyLinting(host, options);
  fixNextJsBuildOutput(host, options);

  // Workspace
  addPathAlias(host, options);

  // Format files
  if (!options.skipFormat) {
    await formatFiles(host);
  }

  return runTasksInSerial(...tasks);
}
