import { execSync } from 'child_process';

import {
  type CreateNxWorkspaceProject,
  ensureCleanupDockerContainers,
  ensureCreateNxWorkspaceProject,
  ensureDockerConnectToLocalRegistry,
  resetDocker,
  waitForDockerLogMatch
} from '@codeware/e2e/utils';
import { dockerBuild, logDebug, logError } from '@codeware/shared/util/misc';
import { checkFilesExist, runNxCommand, tmpProjPath } from '@nx/plugin/testing';
import { agent } from 'supertest';

/**
 * !! Important !!
 *
 * This test suite requires docker to be running.
 */

describe('Test the generated docker setup', () => {
  /** Default workspace project, on MongoDB */
  let project: CreateNxWorkspaceProject;

  /** A second app on Postgres, which runs its migrations when it starts */
  const postgresApp = 'postgres-app';

  /** Both apps bind port 3000 and share the database container names */
  let apps: Array<{ name: string; directory: string; database: string }>;

  /** Run docker compose on an app's `docker-compose.yml`, from the workspace root */
  const compose = (directory: string, args: string) =>
    execSync(`docker compose -f ${directory}/docker-compose.yml ${args}`, {
      cwd: tmpProjPath(),
      encoding: 'utf8',
      stdio: 'pipe'
    });

  vi.setConfig({ testTimeout: 1000_000, hookTimeout: 1000_000 });

  beforeAll(async () => {
    project = await ensureCreateNxWorkspaceProject({
      preset: '@cdwr/nx-payload'
    });

    runNxCommand(
      `g @cdwr/nx-payload:app ${postgresApp} --directory apps/${postgresApp} --database postgres`
    );

    apps = [
      {
        name: project.appName,
        directory: project.appDirectory,
        database: 'mongodb'
      },
      {
        name: postgresApp,
        directory: `apps/${postgresApp}`,
        database: 'postgres'
      }
    ];

    for (const { name } of apps) {
      ensureDockerConnectToLocalRegistry(name);
    }
    await ensureCleanupDockerContainers();
  });

  afterAll(async () => {
    for (const { name } of apps ?? []) {
      await resetDocker(name);
    }
    runNxCommand('reset', { silenceError: true });
  });

  it('should hava a Dockerfile', async () => {
    for (const { directory } of apps) {
      expect(() => checkFilesExist(`${directory}/Dockerfile`)).not.toThrow();
    }
  });

  it.each(['mongodb', 'postgres'])(
    'should build the %s app image with node',
    async (database) => {
      const app = apps.find((a) => a.database === database);
      let error = null;
      try {
        await dockerBuild(
          {
            context: tmpProjPath(),
            dockerfile: `${app.directory}/Dockerfile`,
            name: app.name,
            tag: 'e2e'
          },
          true
        );
      } catch (err) {
        logError('Failed to build docker image', err.message);
        error = err;
      }

      expect(error).toBeNull();
    }
  );

  /** The command that answers once the database accepts connections */
  const readyCommand = {
    // Over TCP, as the compose healthcheck: the image's init server listens on the socket only
    postgres: 'pg_isready -q -h 127.0.0.1 -U postgres',
    mongodb: 'mongosh --quiet --eval "db.runCommand({ ping: 1 })"'
  };

  it.each(['postgres', 'mongodb'] as const)(
    'should start the %s database service alone',
    (service) => {
      const directory = project.appDirectory;

      // A container left by a killed run would make the case pass vacuously
      compose(directory, `rm -sf ${service}`);

      try {
        compose(directory, `up -d ${service}`);

        // Fails when the container exits, as Postgres 18 does on the old mount
        execSync(
          `n=0; until docker exec ${service} ${readyCommand[service]} > /dev/null 2>&1; do n=$((n+1)); [ "$n" -lt 120 ] || exit 1; sleep 1; done`,
          { stdio: 'ignore' }
        );
      } finally {
        // Free the port for the next case
        compose(directory, `rm -sf ${service}`);
      }
    }
  );

  // One app at a time: both bind port 3000 and name their database containers alike
  it.each(['mongodb', 'postgres'])(
    'should start the %s app and detect admin page',
    async (database) => {
      const app = apps.find((a) => a.database === database);
      // Removes the containers and the volumes, so the next case starts clean
      // and the initial migration runs on a fresh database
      const composeDown = () => compose(app.directory, 'down -v');

      composeDown();
      try {
        // Compose starts the app once Postgres is healthy
        compose(app.directory, 'up -d');

        await waitForDockerLogMatch({
          containerName: app.name,
          match: /Ready in \d/,
          timeoutSeconds: 10
        });

        logDebug(`Application ${app.name} started in docker container`);

        // Detect start page status OK
        const startPage = await agent('http://localhost:3000').get('/');
        expect(startPage.status).toBe(200);

        logDebug('Start page is reachable');

        if (database === 'postgres') {
          // Production doesn't push the schema: the tables come from the migration
          await waitForDockerLogMatch({
            containerName: app.name,
            match: /Migrated: +\d{8}_\d{6}_initial/,
            timeoutSeconds: 10
          });

          logDebug('Initial migration ran');
        }

        // Detect admin page status OK after redirect to create admin user form
        const adminPage = await agent('http://localhost:3000')
          .get('/admin')
          .redirects(1);
        expect(adminPage.status).toBe(200);

        logDebug('Admin page is reachable');

        // Shut down
        compose(app.directory, 'down');

        logDebug('Application docker container stopped');

        let stopCode: string;
        try {
          await agent('http://localhost:3000').get('/');
        } catch (error) {
          stopCode = error['code'];
        }
        expect(stopCode).toBe('ECONNREFUSED');
      } finally {
        composeDown();
      }
    }
  );
});
