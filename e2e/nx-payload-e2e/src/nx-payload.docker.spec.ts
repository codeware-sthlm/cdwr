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

describe('Test docker targets', () => {
  /** Default workspace project, on MongoDB */
  let project: CreateNxWorkspaceProject;

  /** A second app on Postgres, which runs its migrations when it starts */
  const postgresApp = 'postgres-app';

  /** Both apps bind port 3000 and share the database container names */
  let apps: Array<{ name: string; directory: string; database: string }>;

  jest.setTimeout(1000_000);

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

  it.each(['postgres', 'mongodb'])(
    'should start the %s database container',
    (database) => {
      const containerName = `${database}-${project.appName}`;

      // A container left by a killed run would make the case pass vacuously
      execSync(`docker rm -f ${containerName}`, { stdio: 'ignore' });

      try {
        // The target returns once the database answers
        const startLog = runNxCommand(`dx:${database} ${project.appName}`);
        expect(startLog).toContain(`Successfully ran target dx:${database}`);

        const running = execSync(
          `docker ps -q -f name=^${containerName}$`
        ).toString();
        expect(running.trim()).not.toBe('');
      } finally {
        // Free the port for the next case
        execSync(`docker rm -f ${containerName}`, { stdio: 'ignore' });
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
      const composeDown = () =>
        execSync(
          `docker compose -f ${app.directory}/docker-compose.yml down -v`,
          { cwd: tmpProjPath(), stdio: 'ignore' }
        );

      composeDown();
      try {
        // Compose starts the app once Postgres is healthy
        const startLog = runNxCommand(`dx:start ${app.name}`);
        expect(startLog).toContain('Successfully ran target dx:start');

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
        const stopLog = runNxCommand(`dx:stop ${app.name}`);
        expect(stopLog).toContain('Successfully ran target dx:stop');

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
