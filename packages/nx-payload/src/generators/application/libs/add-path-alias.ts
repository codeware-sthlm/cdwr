import { type Tree, joinPathFragments, readJson, updateJson } from '@nx/devkit';
import type { PackageJson } from 'nx/src/utils/package-json';

import { extractVersion } from '../../../utils/extract-version';

import type { NormalizedSchema } from './normalize-options';

/**
 * Read the major version of the `typescript` dependency declared in the
 * workspace `package.json`, or `undefined` when it cannot be determined.
 *
 * Runs after the Nx Next app generator has added `typescript`, so the pin is
 * present at this point. The pin is a range (e.g. `~5.9.0`, `^6.0.0`), so the
 * leading number is the major it installs.
 */
function getTypeScriptMajor(tree: Tree): number | undefined {
  const { dependencies, devDependencies } = readJson<PackageJson>(
    tree,
    'package.json'
  );
  const version = devDependencies?.typescript ?? dependencies?.typescript;
  return version === undefined ? undefined : extractVersion(version).major;
}

/** The key a single Payload app reads its config through, as Payload's own templates do */
export const PAYLOAD_CONFIG_ALIAS = '@payload-config';

/** The app's config file, workspace-relative and without a leading `./` */
function payloadConfigFile(directory: string): string {
  return joinPathFragments(directory, 'src/payload.config.ts');
}

/**
 * The alias this app imports its Payload config through.
 *
 * The first app gets `@payload-config`, and so does the same app generated
 * again. A key in `paths` maps to one file, so any further app gets
 * `@payload-config/<name>` beside it in `tsconfig.base.json`.
 */
export function resolvePayloadConfigAlias(
  tree: Tree,
  options: Pick<NormalizedSchema, 'directory' | 'name'>
): string {
  const tsConfig = tree.exists('tsconfig.base.json')
    ? readJson(tree, 'tsconfig.base.json')
    : {};
  const target: unknown =
    tsConfig?.compilerOptions?.paths?.[PAYLOAD_CONFIG_ALIAS];
  const configFile = payloadConfigFile(options.directory);
  const isThisApp =
    Array.isArray(target) &&
    target.some(
      (path) =>
        typeof path === 'string' && joinPathFragments(path) === configFile
    );

  return target === undefined || isThisApp
    ? PAYLOAD_CONFIG_ALIAS
    : `${PAYLOAD_CONFIG_ALIAS}/${options.name}`;
}

/**
 * Add the app's Payload config alias (`resolvePayloadConfigAlias`) to
 * `tsconfig.base.json`.
 *
 * An existing `@payload-config` is never rewritten. A per-app key is always
 * written: project names are unique, so one that is already there was left by
 * a removed app and would point at the wrong file.
 *
 * It's required to follow Payload design pattern in `src/app` files.
 *
 * TypeScript 5 keeps the conventional `baseUrl`-relative, unprefixed alias -
 * `baseUrl` is required so both webpack's TsConfigPathsPlugin and get-tsconfig
 * (used by tsx/Payload CLI) resolve the target without a leading `./`.
 *
 * TypeScript 6 deprecates `baseUrl`, so the alias is stored with an explicit
 * leading `./` and no `baseUrl` instead. This is required because:
 * - get-tsconfig rejects non-relative targets when `baseUrl` is absent, so the
 *   `./` keeps CLI resolution working.
 * - Next.js rewrites path aliases when it strips the deprecated `baseUrl` on
 *   TypeScript 6, and a `./`-prefixed target is left untouched — an unprefixed
 *   one gets a wrong relative offset when the alias lives in a root
 *   `tsconfig.base.json` consumed by an app in a subdirectory, breaking
 *   `next build` type checking.
 *
 * When the TypeScript version cannot be determined the safer TypeScript 6
 * layout is used, since the plugin defaults to Next 16 and the `./` form also
 * resolves correctly on TypeScript 5.
 */
export function addPathAlias(tree: Tree, options: NormalizedSchema): void {
  const alias = options.payloadConfigAlias;
  const tsConfig = readJson(tree, 'tsconfig.base.json');
  if (
    alias === PAYLOAD_CONFIG_ALIAS &&
    alias in (tsConfig?.compilerOptions?.paths ?? {})
  ) {
    return;
  }

  const tsMajor = getTypeScriptMajor(tree);
  const isTs5 = tsMajor !== undefined && tsMajor < 6;
  const configFile = payloadConfigFile(options.directory);

  updateJson(tree, 'tsconfig.base.json', (json) => {
    json.compilerOptions ??= {};
    json.compilerOptions.paths ??= {};

    if (isTs5) {
      json.compilerOptions.baseUrl ??= '.';
      json.compilerOptions.paths[alias] = [configFile];
    } else {
      json.compilerOptions.paths[alias] = [`./${configFile}`];
    }

    return json;
  });
}
