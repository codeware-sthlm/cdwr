import {
  type Tree,
  addProjectConfiguration,
  readNxJson,
  readProjectConfiguration,
  updateNxJson
} from '@nx/devkit';
import { createTreeWithEmptyWorkspace } from '@nx/devkit/testing';

import materializeDxTargets, {
  createDxTargets,
  updateComposePostgres
} from './materialize-dx-targets';

const generatedCompose = `services:
  mongodb:
    image: mongo
    volumes:
      - data:/data/db

  postgres:
    container_name: postgres
    image: postgres
    volumes:
      - pgdata:/var/lib/postgresql/data
`;

function addProject(
  tree: Tree,
  name: string,
  type: 'payload-app' | 'normal-app',
  targets: Record<string, object> = {}
) {
  if (type === 'payload-app') {
    tree.write(`apps/${name}/src/payload.config.ts`, '');
  }
  addProjectConfiguration(tree, name, {
    name,
    root: `apps/${name}`,
    sourceRoot: `apps/${name}/src`,
    projectType: 'application',
    targets
  });
}

function addPayloadPlugin(tree: Tree, options?: Record<string, string>) {
  const nxJson = readNxJson(tree);
  nxJson.plugins ??= [];
  nxJson.plugins.push(
    options
      ? { plugin: '@cdwr/nx-payload/plugin', options }
      : '@cdwr/nx-payload/plugin'
  );
  updateNxJson(tree, nxJson);
}

describe('materialize-dx-targets migration', () => {
  let tree: Tree;

  console.log = jest.fn();
  console.warn = jest.fn();

  beforeEach(() => {
    tree = createTreeWithEmptyWorkspace({ layout: 'apps-libs' });
  });

  describe('createDxTargets', () => {
    const targets = createDxTargets({
      projectName: 'my-app',
      projectRoot: 'apps/my-app'
    });
    const command = (name: string) => targets[name].options['command'];

    it('should run each target as a command', () => {
      for (const target of Object.values(targets)) {
        expect(target.executor).toBe('nx:run-commands');
      }
    });

    it('should scope the container names to the project', () => {
      expect(command('dx:mongodb')).toContain('mongodb-my-app');
      expect(command('dx:postgres')).toContain('postgres-my-app');
    });

    it('should bound both readiness waits', () => {
      expect(command('dx:mongodb')).toContain('-lt 120');
      expect(command('dx:postgres')).toContain('-lt 120');
    });

    it('should read the postgres env files from the project root, .env first', () => {
      expect(command('dx:postgres')).toContain(
        'apps/my-app/.env apps/my-app/.env.local'
      );
    });

    it('should reference the project docker-compose.yml in dx:start and dx:stop', () => {
      expect(command('dx:start')).toBe(
        'docker compose -f apps/my-app/docker-compose.yml up -d'
      );
      expect(command('dx:stop')).toBe(
        'docker compose -f apps/my-app/docker-compose.yml down'
      );
    });
  });

  describe('updateComposePostgres', () => {
    it('should pin postgres 18 and its data mount', () => {
      const updated = updateComposePostgres(generatedCompose);
      expect(updated).toContain('    image: postgres:18\n');
      expect(updated).toContain('      - pgdata:/var/lib/postgresql\n');
      expect(updated).toContain('    image: mongo\n');
    });

    it('should leave a pinned image alone', () => {
      const content = generatedCompose.replace(
        'image: postgres\n',
        'image: postgres:16\n'
      );
      expect(updateComposePostgres(content)).toBe(content);
    });

    it('should keep CRLF line endings', () => {
      const updated = updateComposePostgres(
        generatedCompose.replace(/\n/g, '\r\n')
      );
      expect(updated).toContain('    image: postgres:18\r\n');
      expect(updated).toContain('      - pgdata:/var/lib/postgresql\r\n');
    });

    it('should leave a changed mount alone', () => {
      const content = generatedCompose.replace(
        'pgdata:/var/lib/postgresql/data',
        'db:/var/lib/postgresql/data'
      );
      expect(updateComposePostgres(content)).toBe(content);
    });
  });

  it('should add the dx targets to payload projects only', async () => {
    addProject(tree, 'payload-1', 'payload-app');
    addProject(tree, 'normal', 'normal-app');
    addPayloadPlugin(tree);

    await materializeDxTargets(tree);

    expect(
      Object.keys(readProjectConfiguration(tree, 'payload-1').targets).sort()
    ).toEqual(['dx:mongodb', 'dx:postgres', 'dx:start', 'dx:stop']);
    expect(readProjectConfiguration(tree, 'normal').targets).toEqual({});
  });

  it('should keep a target the project already has', async () => {
    const own = { executor: 'nx:run-commands', options: { command: 'mine' } };
    addProject(tree, 'payload-1', 'payload-app', { 'dx:postgres': own });
    addPayloadPlugin(tree);

    await materializeDxTargets(tree);

    const { targets } = readProjectConfiguration(tree, 'payload-1');
    expect(targets['dx:postgres']).toEqual(own);
    expect(targets['dx:mongodb']).toBeDefined();
  });

  it('should rewrite the generated compose file', async () => {
    addProject(tree, 'payload-1', 'payload-app');
    tree.write('apps/payload-1/docker-compose.yml', generatedCompose);
    addPayloadPlugin(tree);

    await materializeDxTargets(tree);

    expect(tree.read('apps/payload-1/docker-compose.yml', 'utf-8')).toContain(
      'pgdata:/var/lib/postgresql\n'
    );
  });

  it('should remove the dx options from the plugin entry', async () => {
    addProject(tree, 'payload-1', 'payload-app');
    addPayloadPlugin(tree, {
      generateTargetName: 'gen',
      dxMongodbTargetName: 'dx:mongodb',
      dxPostgresTargetName: 'dx:postgres',
      dxStartTargetName: 'dx:start',
      dxStopTargetName: 'dx:stop'
    });

    await materializeDxTargets(tree);

    expect(readNxJson(tree).plugins).toEqual([
      {
        plugin: '@cdwr/nx-payload/plugin',
        options: { generateTargetName: 'gen' }
      }
    ]);
  });

  it('should only rewrite the compose file when the payload plugin is not installed', async () => {
    addProject(tree, 'payload-1', 'payload-app');
    tree.write('apps/payload-1/docker-compose.yml', generatedCompose);

    await materializeDxTargets(tree);

    expect(readProjectConfiguration(tree, 'payload-1').targets).toEqual({});
    expect(tree.read('apps/payload-1/docker-compose.yml', 'utf-8')).toContain(
      'image: postgres:18\n'
    );
  });
});
