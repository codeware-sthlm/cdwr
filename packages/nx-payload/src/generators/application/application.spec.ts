// Prevent @nx/next:init and @cdwr/nx-payload:init from calling createProjectGraphAsync,
// which hits the real filesystem even when given a virtual Tree.
jest.mock('@nx/devkit', () => ({
  ...jest.requireActual('@nx/devkit'),
  createProjectGraphAsync: jest.fn().mockResolvedValue({
    nodes: {},
    dependencies: {}
  })
}));

import { type Tree, readNxJson, readProjectConfiguration } from '@nx/devkit';
import { createTreeWithEmptyWorkspace } from '@nx/devkit/testing';
import { lintConfigHasOverride } from '@nx/eslint/internal';

import { payloadTargets } from '../../utils/definitions';

import { applicationGenerator } from './application';
import type { AppGeneratorSchema } from './schema';

describe('application generator', () => {
  let tree: Tree;
  const options: AppGeneratorSchema = {
    directory: 'apps/test-dir',
    name: 'test-app',
    addPlugin: true,
    skipFormat: true
  };

  console.log = jest.fn();
  console.warn = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    tree = createTreeWithEmptyWorkspace({
      layout: 'apps-libs',
      // Prettier, as before Nx 23.3: an oxfmt tree installs oxfmt out of
      // band, and Jest cannot load it
      formatter: 'prettier'
    });
  });

  afterEach(() => {
    process.removeAllListeners('SIGTERM');
  });

  it('should put the source root in the src folder', async () => {
    await applicationGenerator(tree, options);

    const { root, sourceRoot } = readProjectConfiguration(tree, options.name);
    expect(root).toEqual(options.directory);
    expect(sourceRoot).toEqual(`${options.directory}/src`);
  });

  it('should generate payload files in src folder', async () => {
    await applicationGenerator(tree, options);

    expect(tree.exists(`${options.directory}/src`)).toBeTruthy();
  });

  it('should generate application files in app folder', async () => {
    await applicationGenerator(tree, options);

    expect(tree.exists(`${options.directory}/src/app`)).toBeTruthy();
  });

  it('should generate one test file', async () => {
    await applicationGenerator(tree, options);

    expect(tree.children(`${options.directory}/specs`).length).toBe(1);
  });

  it('should verify generated project base files', async () => {
    await applicationGenerator(tree, options);

    const rootDir = options.directory;
    const srcDir = `${rootDir}/src`;

    expect(tree.exists(`${rootDir}/eslint.config.mjs`)).toBeTruthy();

    expect(tree.exists(`${rootDir}/tsconfig.json`)).toBeTruthy();
    expect(tree.exists(`${rootDir}/tsconfig.spec.json`)).toBeTruthy();

    expect(tree.exists(`${srcDir}/payload.config.ts`)).toBeTruthy();
    expect(tree.exists(`${srcDir}/generated/.gitkeep`)).toBeTruthy();
    expect(tree.exists(`${srcDir}/migrations/.gitkeep`)).toBeTruthy();
  });

  it('should generate docker files', async () => {
    await applicationGenerator(tree, options);
    const rootDir = options.directory;

    expect(tree.exists(`${rootDir}/docker-compose.yml`)).toBeTruthy();
    expect(tree.exists(`${rootDir}/Dockerfile`)).toBeTruthy();
    expect(tree.exists(`${rootDir}/Dockerfile.dockerignore`)).toBeTruthy();

    expect(tree.read(`${rootDir}/Dockerfile`, 'utf-8')).toMatchSnapshot();
  });

  it.each([
    { database: 'mongodb', condition: 'service_started', other: 'postgres' },
    { database: 'postgres', condition: 'service_healthy', other: 'mongodb' }
  ] as const)(
    'should make a $database app wait for $database only',
    async ({ database, condition, other }) => {
      await applicationGenerator(tree, { ...options, database });

      const compose =
        tree.read(`${options.directory}/docker-compose.yml`, 'utf-8') ?? '';
      // The lines indented under the app's `depends_on:`
      const dependsOn = /^ {4}depends_on:\n((?: {6,}.*\n?)+)/m.exec(compose);
      expect(dependsOn?.[1]).toBe(
        `      ${database}:\n        condition: ${condition}\n`
      );
      // The other database's service stays for a later switch
      expect(compose).toMatch(new RegExp(`^ {2}${other}:$`, 'm'));
    }
  );

  it('should not generate e2e application by default', async () => {
    await applicationGenerator(tree, options);

    expect(tree.exists(`${options.directory}-e2e/project.json`)).toBeFalsy();
  });

  it('should generate e2e application', async () => {
    await applicationGenerator(tree, {
      ...options,
      e2eTestRunner: 'playwright'
    });

    expect(tree.exists(`${options.directory}-e2e/project.json`)).toBeTruthy();
  });

  it('should add docker and local env files', async () => {
    await applicationGenerator(tree, options);

    const envFiles = tree
      .children(options.directory)
      .filter((file) => file.match(/\.env/));

    expect(envFiles).toEqual(['.env.docker', '.env.local']);
  });

  it('should setup mongodb in payload config by default', async () => {
    await applicationGenerator(tree, options);

    const content = tree.read(
      `${options.directory}/src/payload.config.ts`,
      'utf-8'
    );
    expect(content.match(/mongooseAdapter/g)).toBeDefined();
  });

  it('should generate payload config with mongodb adapter', async () => {
    await applicationGenerator(tree, { ...options, database: 'mongodb' });

    const content = tree.read(
      `${options.directory}/src/payload.config.ts`,
      'utf-8'
    );
    expect(content).toMatchSnapshot();
  });

  it('should generate payload config with postgres adapter', async () => {
    await applicationGenerator(tree, { ...options, database: 'postgres' });

    const content = tree.read(
      `${options.directory}/src/payload.config.ts`,
      'utf-8'
    );
    expect(content).toMatchSnapshot();
  });

  it('should ship the initial migration with postgres', async () => {
    await applicationGenerator(tree, { ...options, database: 'postgres' });

    const srcDir = `${options.directory}/src`;
    const files = tree.children(`${srcDir}/migrations`).sort();
    expect(files).toHaveLength(3);
    expect(files[0]).toMatch(/^\d{8}_\d{6}_initial\.json$/);
    expect(files[1]).toMatch(/^\d{8}_\d{6}_initial\.ts$/);
    expect(files[2]).toBe('index.ts');
    expect(tree.read(`${srcDir}/payload.config.ts`, 'utf-8')).toContain(
      "import { migrations } from './migrations';"
    );
  });

  it('should keep an empty migrations folder with mongodb', async () => {
    await applicationGenerator(tree, { ...options, database: 'mongodb' });

    const srcDir = `${options.directory}/src`;
    expect(tree.children(`${srcDir}/migrations`)).toEqual(['.gitkeep']);
    expect(tree.read(`${srcDir}/payload.config.ts`, 'utf-8')).not.toContain(
      'migrations'
    );
  });

  it('should add next and payload plugins to nx.json', async () => {
    await applicationGenerator(tree, options);

    const nxJson = readNxJson(tree);
    const plugins = nxJson.plugins.map(
      (p) => typeof p === 'object' && p.plugin
    );

    expect(plugins.includes('@cdwr/nx-payload/plugin')).toBeTruthy();
    expect(plugins.includes('@nx/next/plugin')).toBeTruthy();
  });

  it('should add payload plugin with all options', async () => {
    await applicationGenerator(tree, options);

    const nxJson = readNxJson(tree);
    expect(
      nxJson.plugins.find(
        (p) => typeof p === 'object' && p.plugin === '@cdwr/nx-payload/plugin'
      )
    ).toEqual({
      plugin: '@cdwr/nx-payload/plugin',
      options: {
        generateTargetName: 'gen',
        payloadGraphqlTargetName: 'payload-graphql',
        payloadTargetName: 'payload'
      }
    });
  });

  it('should add project eslint overrides for payload app files', async () => {
    await applicationGenerator(tree, options);

    expect(
      lintConfigHasOverride(
        tree,
        options.directory,
        (override) =>
          override.rules['@nx/enforce-module-boundaries'] === 'off' &&
          override.files.includes('src/app/(payload)/**/*')
      )
    ).toBe(true);
  });

  it('should build standalone next.js app', async () => {
    await applicationGenerator(tree, options);

    const nextConfig = tree
      .read(`${options.directory}/next.config.mjs`, 'utf-8')
      .replaceAll(/(\s|\n)/g, '');
    expect(nextConfig).toContain(`output:'standalone'`);
    expect(nextConfig).toContain(
      `outputFileTracingRoot:path.join(__dirname,'../../')`
    );
  });

  it('should declare @payloadcms/next/css module in index.d.ts', async () => {
    await applicationGenerator(tree, options);

    const declarations = tree.read(`${options.directory}/index.d.ts`, 'utf-8');
    expect(declarations).toContain("declare module '@payloadcms/next/css';");
  });

  it('should add payload config path alias once to tsconfig.base.json', async () => {
    await applicationGenerator(tree, options);

    const tsConfig = JSON.parse(tree.read('tsconfig.base.json', 'utf-8'));
    expect(tsConfig.compilerOptions.paths['@payload-config']).toEqual([
      `./${options.directory}/src/payload.config.ts`
    ]);

    // Add another app and the process should not throw
    // due to the path already being added
    await applicationGenerator(tree, {
      ...options,
      name: 'new-app',
      directory: 'apps/new-app'
    });
  });

  it('should give a second app its own payload config alias and import it', async () => {
    await applicationGenerator(tree, options);
    await applicationGenerator(tree, {
      ...options,
      name: 'new-app',
      directory: 'apps/new-app'
    });

    const { paths } = JSON.parse(
      tree.read('tsconfig.base.json', 'utf-8')
    ).compilerOptions;
    expect(paths['@payload-config']).toEqual([
      `./${options.directory}/src/payload.config.ts`
    ]);
    expect(paths['@payload-config/new-app']).toEqual([
      './apps/new-app/src/payload.config.ts'
    ]);

    const imports = (root: string) =>
      [
        'layout.tsx',
        'admin/[[...segments]]/page.tsx',
        'admin/[[...segments]]/not-found.tsx',
        'api/[...slug]/route.ts',
        'api/graphql/route.ts',
        'api/graphql-playground/route.ts'
      ].map(
        (file) =>
          tree
            .read(`${root}/src/app/(payload)/${file}`, 'utf-8')
            ?.match(/import config from '([^']+)'/)?.[1]
      );
    expect(new Set(imports('apps/new-app'))).toEqual(
      new Set(['@payload-config/new-app'])
    );
    expect(new Set(imports(options.directory))).toEqual(
      new Set(['@payload-config'])
    );
  });

  describe('opt-out plugin inference (legacy apps)', () => {
    beforeAll(() => {
      process.env['NX_ADD_PLUGINS'] = 'false';
    });
    afterAll(() => {
      delete process.env['NX_ADD_PLUGINS'];
    });

    beforeEach(async () => {
      await applicationGenerator(tree, { ...options, addPlugin: undefined });
    });

    it('should not add any plugins to nx.json', async () => {
      const nxJson = readNxJson(tree);
      expect(nxJson.plugins).toBeUndefined();
    });

    it('should add all payload targets to project configuration', async () => {
      const projectJson = readProjectConfiguration(tree, options.name);
      for (const target of payloadTargets) {
        expect(projectJson.targets[target]).toBeDefined();
      }
    });

    it('should generate build outputs to project root', async () => {
      const projectJson = readProjectConfiguration(tree, options.name);
      expect(projectJson.targets?.build?.options?.outputPath).toBe(
        options.directory
      );
    });

    it('should disable linting', async () => {
      const projectJson = readProjectConfiguration(tree, options.name);
      expect(projectJson.targets?.lint?.executor).toBe('nx:noop');
    });
  });
});
