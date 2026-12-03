import { NX_VERSION, type Tree, ensurePackage } from '@nx/devkit';

import type { NormalizedSchema } from './normalize-options';

/**
 * Update `eslint.config.mjs` to ignore Nx module boundaries rule
 * for `src/app/(payload)` folder.
 *
 * Otherwise there will be lint errors for path alias `@payload-config`
 * since it points to a file within the project itself.
 */
export function updateEslintConfig(
  host: Tree,
  options: NormalizedSchema
): void {
  if (options.linter === 'none') {
    return;
  }

  // An optional peer: installed at the workspace's nx version, then the
  // subpath export it carries is required from there
  ensurePackage('@nx/eslint', NX_VERSION);
  const { addOverrideToLintConfig } =
    require('@nx/eslint/internal') as typeof import('@nx/eslint/internal');

  addOverrideToLintConfig(
    host,
    options.directory,
    {
      files: ['src/app/(payload)/**/*'],
      rules: {
        '@nx/enforce-module-boundaries': 'off'
      }
    },
    { insertAtTheEnd: true }
  );
}
