import { type Tree, readJson, updateJson, writeJson } from '@nx/devkit';
import { createTreeWithEmptyWorkspace } from '@nx/devkit/testing';

import { addPathAlias, resolvePayloadConfigAlias } from './add-path-alias';
import type { NormalizedSchema } from './normalize-options';

describe('addPathAlias', () => {
  let tree: Tree;

  const options = {
    name: 'app-default',
    directory: 'apps/app-default',
    payloadConfigAlias: '@payload-config'
  } as NormalizedSchema;

  beforeEach(() => {
    tree = createTreeWithEmptyWorkspace({ layout: 'apps-libs' });
    writeJson(tree, 'tsconfig.base.json', { compilerOptions: {} });
  });

  const setTypeScript = (spec: string | undefined): void => {
    updateJson(tree, 'package.json', (json) => {
      json.devDependencies ??= {};
      if (spec === undefined) {
        delete json.devDependencies.typescript;
      } else {
        json.devDependencies.typescript = spec;
      }
      return json;
    });
  };

  it('adds an unprefixed, baseUrl-relative alias on TypeScript 5', () => {
    setTypeScript('~5.9.0');

    addPathAlias(tree, options);

    const { compilerOptions } = readJson(tree, 'tsconfig.base.json');
    expect(compilerOptions.baseUrl).toBe('.');
    expect(compilerOptions.paths['@payload-config']).toEqual([
      'apps/app-default/src/payload.config.ts'
    ]);
  });

  it('adds a ./-prefixed alias without baseUrl on TypeScript 6', () => {
    setTypeScript('~6.0.3');

    addPathAlias(tree, options);

    const { compilerOptions } = readJson(tree, 'tsconfig.base.json');
    expect(compilerOptions.baseUrl).toBeUndefined();
    expect(compilerOptions.paths['@payload-config']).toEqual([
      './apps/app-default/src/payload.config.ts'
    ]);
  });

  it('defaults to the ./-prefixed alias when TypeScript is not declared', () => {
    setTypeScript(undefined);

    addPathAlias(tree, options);

    const { compilerOptions } = readJson(tree, 'tsconfig.base.json');
    expect(compilerOptions.baseUrl).toBeUndefined();
    expect(compilerOptions.paths['@payload-config']).toEqual([
      './apps/app-default/src/payload.config.ts'
    ]);
  });

  it('is a no-op when the alias already exists', () => {
    setTypeScript('~6.0.3');
    updateJson(tree, 'tsconfig.base.json', (json) => {
      json.compilerOptions.paths = {
        '@payload-config': ['existing/value.ts']
      };
      return json;
    });

    addPathAlias(tree, options);

    const { compilerOptions } = readJson(tree, 'tsconfig.base.json');
    expect(compilerOptions.paths['@payload-config']).toEqual([
      'existing/value.ts'
    ]);
  });

  it('writes a second app under its own key beside the first', () => {
    setTypeScript('^6.0.0');
    writeJson(tree, 'tsconfig.base.json', {
      compilerOptions: {
        paths: {
          '@payload-config': ['./apps/app-default/src/payload.config.ts']
        }
      }
    });

    addPathAlias(tree, {
      ...options,
      name: 'other-app',
      directory: 'apps/other-app',
      payloadConfigAlias: '@payload-config/other-app'
    });

    const { compilerOptions } = readJson(tree, 'tsconfig.base.json');
    expect(compilerOptions.paths).toEqual({
      '@payload-config': ['./apps/app-default/src/payload.config.ts'],
      '@payload-config/other-app': ['./apps/other-app/src/payload.config.ts']
    });
  });

  it('rewrites a per-app key left by a removed app', () => {
    setTypeScript('^6.0.0');
    writeJson(tree, 'tsconfig.base.json', {
      compilerOptions: {
        paths: {
          '@payload-config': ['./apps/app-default/src/payload.config.ts'],
          '@payload-config/other-app': ['./apps/old/src/payload.config.ts']
        }
      }
    });

    addPathAlias(tree, {
      ...options,
      name: 'other-app',
      directory: 'apps/other-app',
      payloadConfigAlias: '@payload-config/other-app'
    });

    const { compilerOptions } = readJson(tree, 'tsconfig.base.json');
    expect(compilerOptions.paths['@payload-config/other-app']).toEqual([
      './apps/other-app/src/payload.config.ts'
    ]);
  });
});

describe('resolvePayloadConfigAlias', () => {
  let tree: Tree;
  const app = { name: 'app-default', directory: 'apps/app-default' };

  beforeEach(() => {
    tree = createTreeWithEmptyWorkspace({ layout: 'apps-libs' });
  });

  const withAlias = (target: string): void =>
    writeJson(tree, 'tsconfig.base.json', {
      compilerOptions: { paths: { '@payload-config': [target] } }
    });

  it('gives the first app @payload-config', () => {
    writeJson(tree, 'tsconfig.base.json', { compilerOptions: {} });
    expect(resolvePayloadConfigAlias(tree, app)).toBe('@payload-config');
  });

  it.each([
    './apps/app-default/src/payload.config.ts',
    'apps/app-default/src/payload.config.ts'
  ])('keeps @payload-config for the app it points at (%s)', (target) => {
    withAlias(target);
    expect(resolvePayloadConfigAlias(tree, app)).toBe('@payload-config');
  });

  it.each(['./apps/app-default', 'apps/app-default/'])(
    'keeps @payload-config when the directory is written as %s',
    (directory) => {
      withAlias('apps/app-default/src/payload.config.ts');
      expect(resolvePayloadConfigAlias(tree, { ...app, directory })).toBe(
        '@payload-config'
      );
    }
  );

  it('gives a further app a key of its own', () => {
    withAlias('./apps/app-default/src/payload.config.ts');
    expect(
      resolvePayloadConfigAlias(tree, {
        name: 'other-app',
        directory: 'apps/other-app'
      })
    ).toBe('@payload-config/other-app');
  });
});
