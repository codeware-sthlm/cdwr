/**
 * Unit tests for the action's main functionality.
 *
 * These should be run as if the action was called from a workflow.
 * Specifically, the inputs listed in `action.yml` should be set as environment
 * variables following the pattern `INPUT_<INPUT_NAME>`.
 */

import * as core from '@actions/core';

import * as flyDeployment from './fly-deployment';
import * as main from './main';
import type { ActionInputs } from './schemas/action-inputs.schema';
import type { ActionOutputs } from './schemas/action-outputs.schema';

vi.mock('@homebridge/node-pty-prebuilt-multiarch', () => ({
  spawn: vi.fn()
}));
vi.mock('@actions/core');
vi.mock('./fly-deployment');

/** A long flyctl log whose own Error line comes last */
const flyError =
  'Error: failed to fetch an image or build from source: error building: exit code 1';
const buildLog = [
  'Command failed: flyctl deploy',
  ...Array.from({ length: 200 }, (_, i) => `#5 extracting layer ${i}`),
  flyError
].join('\n');

describe('main', () => {
  const getBooleanInputMock = vi.spyOn(core, 'getBooleanInput');
  const getInputMock = vi.spyOn(core, 'getInput');
  const getMultilineInputMock = vi.spyOn(core, 'getMultilineInput');
  const setFailedMock = vi.spyOn(core, 'setFailed');
  const setOutputMock = vi.spyOn(core, 'setOutput');

  const runMock = vi.spyOn(main, 'run');
  const flyDeploymentMock = vi.spyOn(flyDeployment, 'flyDeployment');

  beforeEach(() => {
    vi.clearAllMocks();

    // Default mock values
    getBooleanInputMock.mockImplementation(() => true);
    getInputMock.mockImplementation((name: string) => {
      if (name === 'apps') return '[]';
      if (name === 'app-details') return '{}';
      if (name === 'environment') return 'production';
      if (name === 'images') return '';
      if (name === 'images-path') return '';
      if (name === 'infisical-site') return 'eu';
      return name;
    });
    getMultilineInputMock.mockImplementation(() => []);
  });

  it('should run without exceptions', async () => {
    await main.run();
    expect(runMock).toHaveReturned();
  });

  it('should print inputs debug information', async () => {
    await main.run();
    expect(core.debug).toHaveBeenCalled();
  });

  it('should have valid inputs with all inputs provided truthly', async () => {
    const apps: ActionInputs['apps'] = [
      {
        name: 'app1',
        flyConfigFile: 'apps/app1/fly.toml',
        githubConfig: {},
        version: '1.0.0',
        previousVersion: '0.9.0'
      },
      {
        name: 'app2',
        flyConfigFile: 'apps/app2/fly.toml',
        githubConfig: {},
        version: '1.0.0',
        previousVersion: '0.9.0'
      }
    ];
    getInputMock.mockImplementation((name: string) => {
      if (name === 'apps') return JSON.stringify(apps);
      if (name === 'app-details')
        return '{"web":[{"tenant":"t1","secretNames":["KEY"]}]}';
      if (name === 'environment') return 'production';
      if (name === 'images') return '';
      if (name === 'images-path') return '';
      if (name === 'infisical-site') return 'us';
      return name;
    });
    await main.run();

    expect(flyDeploymentMock).toHaveBeenCalledWith({
      appDetails: { web: [{ tenant: 't1', secretNames: ['KEY'] }] },
      apps,
      env: [],
      environment: 'production',
      flyApiToken: 'fly-api-token',
      flyOrg: 'fly-org',
      flyRegion: 'fly-region',
      flyTraceCli: true,
      flyConsoleLogs: true,
      images: undefined,
      infisicalClientId: 'infisical-client-id',
      infisicalClientSecret: 'infisical-client-secret',
      infisicalProjectId: 'infisical-project-id',
      infisicalSite: 'us',
      optOutDepotBuilder: true,
      secrets: [],
      token: 'token'
    } satisfies ActionInputs);
    expect(runMock).toHaveReturned();
  });

  it('should have valid inputs with only required inputs provided', async () => {
    getInputMock.mockImplementation((name: string) => {
      switch (name) {
        case 'token':
          return name;
        case 'environment':
          return 'production';
        default:
          return '';
      }
    });
    await main.run();

    expect(flyDeploymentMock).toHaveBeenCalledWith({
      apps: [],
      appDetails: {},
      env: [],
      environment: 'production',
      flyApiToken: '',
      flyOrg: '',
      flyRegion: '',
      flyTraceCli: true,
      flyConsoleLogs: true,
      images: undefined,
      infisicalClientId: undefined,
      infisicalClientSecret: undefined,
      infisicalProjectId: undefined,
      infisicalSite: undefined,
      optOutDepotBuilder: true,
      secrets: [],
      token: 'token'
    } satisfies ActionInputs);
    expect(runMock).toHaveReturned();
  });

  it('fails when images arrive without apps', async () => {
    getInputMock.mockImplementation((name: string) => {
      if (name === 'apps') return '[]';
      if (name === 'app-details') return '{}';
      if (name === 'environment') return 'preview';
      if (name === 'images')
        return '{"cdwr-headless-pr-1-moon":"registry.fly.io/x:1"}';
      if (name === 'images-path') return '';
      if (name === 'infisical-site') return 'eu';
      return name;
    });

    await main.run();

    expect(flyDeploymentMock).not.toHaveBeenCalled();
    expect(setFailedMock).toHaveBeenCalledWith(
      expect.stringContaining('no apps arrived')
    );
  });

  it('should have invalid inputs with missing required inputs', async () => {
    getInputMock.mockReturnValue('');
    await main.run();

    expect(setFailedMock).toHaveBeenCalled();
  });

  it('should set outputs', async () => {
    const result: ActionOutputs = {
      environment: 'preview',
      projects: [
        {
          action: 'deploy',
          app: 'app-one-app',
          name: 'app-one',
          projectName: 'app-one',
          url: 'one.preview.io'
        },
        {
          action: 'deploy',
          app: 'app-two-app',
          name: 'app-two',
          projectName: 'app-two',
          url: 'two.preview.io'
        },
        {
          action: 'failed',
          appOrProject: 'web-two',
          error: 'deployment error'
        }
      ]
    };
    flyDeploymentMock.mockResolvedValue(result);
    await main.run();

    expect(setOutputMock).toHaveBeenCalledWith('environment', 'preview');
    expect(setOutputMock).toHaveBeenCalledWith('deployed', {
      'app-one': 'one.preview.io',
      'app-two': 'two.preview.io'
    });
    expect(setOutputMock).toHaveBeenCalledWith('failed', ['web-two']);

    expect(setFailedMock).toHaveBeenCalledWith(
      'Deployment failed for 1 project(s):\nweb-two: deployment error'
    );
  });

  it('should list skipped projects in the summary without failing', async () => {
    flyDeploymentMock.mockResolvedValue({
      environment: 'production',
      projects: [
        {
          action: 'skipped',
          appOrProject: 'cms',
          reason: 'abcdef1 is older than cms-1.2.3'
        }
      ]
    } satisfies ActionOutputs);

    await main.run();

    expect(core.summary.addList).toHaveBeenCalledWith([
      'cms: abcdef1 is older than cms-1.2.3'
    ]);
    expect(setFailedMock).not.toHaveBeenCalled();
  });

  it('should handle errors', async () => {
    getInputMock.mockImplementation((name: string) => {
      if (name === 'apps') return '[]';
      if (name === 'app-details') return '{}';
      if (name === 'environment') return 'production';
      if (name === 'images') return '';
      if (name === 'images-path') return '';
      if (name === 'infisical-site') return 'eu';
      return name;
    });
    const error = new Error('error message');
    flyDeploymentMock.mockRejectedValue(error);

    await main.run();
    expect(setFailedMock).toHaveBeenCalledWith('error message');
  });

  it('logs a long error in full and annotates its last Error line', async () => {
    flyDeploymentMock.mockRejectedValue(new Error(buildLog));

    await main.run();

    expect(core.info).toHaveBeenCalledWith(buildLog);
    expect(setFailedMock).toHaveBeenCalledWith(
      `Command failed: flyctl deploy\n…\n${flyError}`
    );
  });

  it('annotates the Error line of each failed project', async () => {
    flyDeploymentMock.mockResolvedValue({
      environment: 'preview',
      projects: [{ action: 'failed', appOrProject: 'cms', error: buildLog }]
    } satisfies ActionOutputs);

    await main.run();

    expect(setFailedMock).toHaveBeenCalledWith(
      `Deployment failed for 1 project(s):\ncms: Command failed: flyctl deploy\n…\n${flyError}`
    );
  });
});
