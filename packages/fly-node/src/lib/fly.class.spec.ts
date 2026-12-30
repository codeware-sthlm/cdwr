import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync
} from 'fs';
import process from 'process';

import { SpawnError, spawn, spawnPty } from '@codeware/shared/util/misc';
import { parse as parseToml } from 'smol-toml';
import { Mock, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ExecFlyOptions, Fly } from './fly.class';
import {
  mockAppsListResponse,
  mockCreateAppResponse,
  mockDefs,
  mockListCertForAllResponse,
  mockListCertForAppResponse,
  mockListIpResponse,
  mockListPostgresResponse,
  mockListPostgresUsersResponse,
  mockListSecretForAllResponse,
  mockListSecretForAppResponse,
  mockPartialStatusResponse,
  mockShowConfigResponse,
  mockStatusResponse,
  mockVersionResponse
} from './mocks';
import type { Config } from './types';

vi.mock('console');
vi.mock('fs', async () => {
  const actual = await vi.importActual<typeof import('fs')>('fs');
  return {
    // Only mock `appendFileSync`, `existsSync`, `mkdirSync` and `writeFileSync`,
    // and `readFileSync` for a saved fly config, which holds a build section
    ...actual,
    appendFileSync: vi.fn(),
    existsSync: vi.fn().mockReturnValue(true),
    mkdirSync: vi.fn(),
    readFileSync: vi.fn((path: string, options?: BufferEncoding) =>
      /fly\..+\.toml$/.test(String(path))
        ? "[build]\n  dockerfile = 'Dockerfile'\n"
        : actual.readFileSync(path, options)
    ),
    writeFileSync: vi.fn()
  };
});
vi.mock('os');
vi.mock('@codeware/shared/util/misc', async () => ({
  // Only mock `spawn` function
  ...(await vi.importActual('@codeware/shared/util/misc')),
  spawn: vi.fn(),
  spawnPty: vi.fn()
}));

describe('Fly', () => {
  /**
   * Whether to enable debug logging during test development.
   * Command mock details are printed to console.
   */
  const enableDebugLogging = false;

  const mockConsoleInfo = vi.spyOn(console, 'log');
  const mockConsoleError = vi.spyOn(console, 'error');

  if (!enableDebugLogging) {
    mockConsoleInfo.mockImplementation(() => vi.fn());
    mockConsoleError.mockImplementation(() => vi.fn());
  }

  /**
   * Mocked fly configuration for the tests
   * - logger is mocked
   * - token is provided
   */
  const mockFlyConfig: Config = {
    logger: {
      info: mockConsoleInfo as Mock,
      error: mockConsoleError as Mock,
      // Tip! Set to `true` to print mock details
      traceCLI: enableDebugLogging
    },
    token: mockDefs.token
  };

  const mockSpawn = vi.mocked(spawn);
  const mockSpawnPty = vi.mocked(spawnPty);
  const mockAppendFileSync = vi.mocked(appendFileSync);
  const mockExistsSync = vi.mocked(existsSync);
  const mockReadFileSync = vi.mocked(readFileSync);
  const mockMkdirSync = vi.mocked(mkdirSync);
  const mockWriteFileSync = vi.mocked(writeFileSync);

  /**
   * Assert that `spawn` was called with the given arguments.
   *
   * Match provided arguments exactly (`exact`), some should match (`some`)
   * or the call should not be made (`not`).
   *
   * Argument order is also validated.
   *
   * @param matchArgs - The matching strategy to use for the arguments
   * @param args - The arguments to check
   * @param options - Spawn and test options
   */
  const assertSpawn = (
    matchArgs: 'exact' | 'not' | 'some',
    args: Array<string>,
    options: ExecFlyOptions = { streamToConsole: false }
  ) => {
    // Determine which mock to use
    const mockSpawnUsed = options?.prompt ? mockSpawnPty : mockSpawn;

    // Check negative test first - ignore options
    if (matchArgs === 'not') {
      // Assert that the call was not made
      expect(mockSpawnUsed).not.toHaveBeenCalledWith(
        expect.stringMatching(/^fly/),
        expect.arrayContaining(args),
        expect.anything()
      );
      return;
    }

    // Find call that matches our arguments
    const matchingCall = mockSpawnUsed.mock.calls.find(
      (call) =>
        call[0].match(/^fly/) && args.every((arg) => call[1].includes(arg))
    );

    // Assert normally when a call could not be found.
    // It should fail but provide a better DX to the user.
    if (!matchingCall) {
      expect(mockSpawnUsed).toHaveBeenCalledWith(
        expect.stringMatching(/^fly/),
        expect.arrayContaining(args),
        options
      );
      // Type guard
      return;
    }

    // Analyze the call arguments
    const actualArgs = matchingCall[1];
    const actualOptions = matchingCall[2];
    switch (matchArgs) {
      case 'exact':
        expect(actualArgs).toEqual(args);
        expect(actualOptions).toEqual(options);
        break;
      case 'some': {
        // Otherwise, check that the arguments are defined in the correct order
        const actualArgsInUse = actualArgs.filter((arg) => args.includes(arg));
        expect(actualArgsInUse).toEqual(args);
        expect(actualOptions).toEqual(options);
        break;
      }
    }
  };

  /**
   * Setup mock implementations for Fly commands via `exec`.
   *
   * **Must be in sync with `mockDefs` to work correctly**
   *
   * A set of base rules are always applied and can be complemented
   * with additional custom rules for each test.
   *
   * The rules should match a fly command and decide whether to resolve
   * or reject the promise with the appropriate output.
   *
   * For commands that doesn't match a rule will return valid JSON for empty
   * output when `--json` flag is used with or without `list`.
   *
   * @param rules - The rules to apply to the mock execution
   */
  const setupFlyMocks = (
    rules: Array<{
      /** The matched fly command to mock (exclude `fly/flyctl` prefix) */
      cmdMatch: RegExp;
      /** Whether to resolve or reject the promise */
      resolveOrReject: 'resolve' | 'reject';
      /** The stdout or error message to return */
      output: string;
      /**
       * The number of times the rule can be applied.
       * For example 1 mimics `mockExec.mockImplementationOnce`.
       */
      calls?: number;
    }> = []
  ) => {
    // Base rules that are always applied
    const baseRules: typeof rules = [
      {
        cmdMatch: /auth whoami/,
        resolveOrReject: 'resolve', // Defaults to authenticated to fly.io
        output: 'user@example.com'
      },
      {
        cmdMatch: /status( --app new-app)? --json/,
        resolveOrReject: 'reject',
        output: 'App not found',
        calls: 1
      },
      {
        cmdMatch: /status --app new-app/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockStatusResponse(mockDefs.newApp))
      },
      {
        cmdMatch: /status --app generated-name-app --json/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockStatusResponse(mockDefs.generatedAppName))
      },
      {
        cmdMatch: /status (--app test-app|--config test\/fly\.toml)/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockStatusResponse(mockDefs.testApp))
      },
      {
        cmdMatch: /apps create new-app/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockCreateAppResponse(mockDefs.newApp))
      },
      {
        cmdMatch: /apps create --generate-name/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockCreateAppResponse(mockDefs.generatedAppName))
      },
      {
        cmdMatch: /apps list/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockAppsListResponse)
      },
      {
        cmdMatch: /status --app unknown-app/,
        resolveOrReject: 'reject',
        output: 'App not found'
      },
      {
        cmdMatch: /certs list --app .*/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockListCertForAppResponse)
      },
      {
        cmdMatch: /config show (--app test-app|--config test\/fly\.toml)/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockShowConfigResponse(mockDefs.testApp))
      },
      {
        cmdMatch: /config show --config new\/fly\.toml/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockShowConfigResponse(mockDefs.newApp))
      },
      {
        cmdMatch: /config show --config unknown\/fly\.toml/,
        resolveOrReject: 'reject',
        output: 'Config not found'
      },
      {
        cmdMatch: /config save --app .*/,
        resolveOrReject: 'resolve',
        output: 'void'
      },
      {
        cmdMatch: /postgres (attach|detach) .* --app .* --yes/,
        resolveOrReject: 'resolve',
        output: 'void'
      },
      {
        cmdMatch: /postgres list --json/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockListPostgresResponse)
      },
      {
        cmdMatch: /postgres users list --app db-app-attached/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockListPostgresUsersResponse)
      },
      {
        cmdMatch: /postgres users list --app db-app-prestine/,
        resolveOrReject: 'resolve',
        output: JSON.stringify([])
      },
      {
        cmdMatch: /secrets list --app .*/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockListSecretForAppResponse)
      },
      {
        cmdMatch: /version --json/,
        resolveOrReject: 'resolve',
        output: JSON.stringify(mockVersionResponse)
      }
    ];

    // Let user override base rules
    const allRules = [...rules, ...baseRules];

    // Mock spawn function with the rules
    mockSpawn.mockImplementation((_, args) => {
      // Find the rules that match the command (without `fly/flyctl` prefix)
      const cmd = args.join(' ');
      for (const rule of allRules.filter(
        (r) => r.calls !== 0 && cmd.match(r.cmdMatch)
      )) {
        if (mockFlyConfig?.logger?.traceCLI) {
          console.debug('[ MOCK ]', rule);
        }
        // Decrement the number of calls for the rule
        if (Number.isInteger(rule.calls) && rule.calls) {
          rule.calls--;
        }
        // Return the rule result
        return (
          rule.resolveOrReject === 'resolve'
            ? Promise.resolve({ stdout: rule.output, stderr: '' })
            : Promise.reject(new Error(rule.output))
        ) as ReturnType<typeof spawn>;
      }

      // Default JSON responses for empty results
      const response = {
        stdout: cmd.match(/.* list .* --json/)
          ? '[]'
          : cmd.match(/--json/)
            ? '{}'
            : '',
        stderr: ''
      };
      if (mockFlyConfig?.logger?.traceCLI) {
        console.debug('[ MOCK ]', response);
      }
      return Promise.resolve(response) as ReturnType<typeof spawn>;
    });
  };

  let origProcessEnv: typeof process.env;

  beforeAll(() => {
    // Save original process.env before the tests
    origProcessEnv = process.env;
  });

  afterAll(() => {
    process.env = origProcessEnv;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockExistsSync.mockReturnValue(true);
    setupFlyMocks();
  });

  describe('cli', () => {
    it('should check installed and return true when cli is installed', async () => {
      const fly = new Fly(mockFlyConfig);
      expect(await fly.cli.isInstalled()).toBe(true);
    });

    it('should check installed and return false when cli is not installed', async () => {
      setupFlyMocks([
        {
          cmdMatch: /version/,
          resolveOrReject: 'reject',
          output: 'not installed'
        }
      ]);
      const fly = new Fly(mockFlyConfig);
      expect(await fly.cli.isInstalled()).toBe(false);
    });
  });

  describe('initialization', () => {
    it('should not trace logs by default', async () => {
      const fly = new Fly();
      expect(fly['logger'].traceCLI).toBe(false);
    });

    it('should not debug logs by default', async () => {
      const fly = new Fly();
      expect(fly['logger'].debug).toBe(false);
      await fly.apps.list();
      assertSpawn('exact', ['apps', 'list', '--json']);
    });

    it('should not verbose logs by default', async () => {
      const fly = new Fly();
      expect(fly['logger'].verbose).toBe(false);
      await fly.apps.list();
      assertSpawn('exact', ['apps', 'list', '--json']);
    });

    it('should append debug flag to commands when enabled', async () => {
      const fly = new Fly({
        ...mockFlyConfig,
        logger: { ...mockFlyConfig.logger, debug: true }
      });
      await fly.apps.list();
      assertSpawn('some', ['--debug']);
    });

    it('should append verbose flag to commands when enabled', async () => {
      const fly = new Fly({
        ...mockFlyConfig,
        logger: { ...mockFlyConfig.logger, verbose: true }
      });
      await fly.apps.list();
      assertSpawn('some', ['--verbose']);
    });

    it('should set redact secrets to true by default', async () => {
      const fly = new Fly();
      expect(fly['logger'].redactSecrets).toBe(true);
    });

    it('should throw error when running command and fly is not installed', async () => {
      setupFlyMocks([
        {
          cmdMatch: /version/,
          resolveOrReject: 'reject',
          output: 'not installed',
          calls: 1
        }
      ]);

      const fly = new Fly(mockFlyConfig);
      await expect(async () => await fly.apps.create()).rejects.toThrow(
        /Fly CLI must be installed to use this library/
      );
    });

    it('should log the error and return false without assert option when fly is not ready', async () => {
      setupFlyMocks([
        {
          cmdMatch: /auth whoami/,
          resolveOrReject: 'reject',
          output: 'Not logged in'
        }
      ]);

      const fly = new Fly(mockFlyConfig);

      expect(async () => await fly.isReady()).not.toThrow();

      const status = await fly.isReady();

      expect(mockConsoleInfo).toHaveBeenCalledWith(
        expect.stringContaining('Fly client is not ready')
      );
      expect(mockConsoleInfo).not.toHaveBeenCalledWith(
        expect.stringContaining('Fly client is ready')
      );
      expect(status).toBe(false);
    });

    it('should throw error when fly is not verified with assert option', async () => {
      setupFlyMocks([
        {
          cmdMatch: /auth whoami/,
          resolveOrReject: 'reject',
          output: 'Not logged in'
        }
      ]);

      const fly = new Fly(mockFlyConfig);

      await expect(fly.isReady('assert')).rejects.toThrow(/Not logged in/);
      expect(mockConsoleInfo).not.toHaveBeenCalledWith(
        expect.stringContaining('Fly client is ready')
      );
      expect(mockConsoleInfo).not.toHaveBeenCalledWith(
        expect.stringContaining('Fly client is not ready')
      );
    });

    it('should check authentication before invoking a command', async () => {
      const fly = new Fly(mockFlyConfig);
      const status = await fly.isReady();

      assertSpawn('exact', ['auth', 'whoami']);
      expect(status).toBe(true);
    });

    it('should set FLY_ACCESS_TOKEN with token from config when provided', async () => {
      delete process.env['FLY_ACCESS_TOKEN'];

      const fly = new Fly({ ...mockFlyConfig, token: 'api-token' });

      expect(fly).toBeDefined();
      expect(process.env['FLY_ACCESS_TOKEN']).toBe('api-token');
    });
  });

  // This test suite ensures that the type `AppOrConfig` is correctly handled
  // by the constructor and the functions that use it.
  // The type enforce usage of only one of `app` or `config` to be provided.
  // When used in the constructor all functions should infer `app` or `config`
  // from the constructor unless overridden by the function itself.
  describe('provide app or config to constructor or function', () => {
    const testMatrix: Array<{
      name: string;
      noOptionFn: (fly: typeof Fly.prototype) => Promise<unknown>;
      appOptionFn: (fly: typeof Fly.prototype) => Promise<unknown>;
      configOptionFn: (fly: typeof Fly.prototype) => Promise<unknown>;
      expectAppCmdArgs: Array<string>;
      expectConfigCmdArgs: Array<string>;
    }> = [
      {
        name: 'certs.add',
        noOptionFn: async (fly) => fly.certs.add('test.com'),
        appOptionFn: async (fly) =>
          fly.certs.add('test.com', { app: mockDefs.testApp }),
        configOptionFn: async (fly) =>
          fly.certs.add('test.com', { config: mockDefs.testConfig }),
        expectAppCmdArgs: [
          'certs',
          'add',
          'test.com',
          '--app',
          mockDefs.testApp,
          '--json'
        ],
        expectConfigCmdArgs: [
          'certs',
          'add',
          'test.com',
          '--config',
          mockDefs.testConfig,
          '--json'
        ]
      },
      {
        name: 'certs.list',
        noOptionFn: async (fly) => fly.certs.list(),
        appOptionFn: async (fly) => fly.certs.list({ app: mockDefs.testApp }),
        configOptionFn: async (fly) =>
          fly.certs.list({ config: mockDefs.testConfig }),
        expectAppCmdArgs: [
          'certs',
          'list',
          '--app',
          mockDefs.testApp,
          '--json'
        ],
        expectConfigCmdArgs: [
          'certs',
          'list',
          '--config',
          mockDefs.testConfig,
          '--json'
        ]
      },
      {
        name: 'certs.remove',
        noOptionFn: async (fly) => fly.certs.remove('test.com'),
        appOptionFn: async (fly) =>
          fly.certs.remove('test.com', { app: mockDefs.testApp }),
        configOptionFn: async (fly) =>
          fly.certs.remove('test.com', { config: mockDefs.testConfig }),
        expectAppCmdArgs: [
          'certs',
          'remove',
          'test.com',
          '--app',
          mockDefs.testApp,
          '--yes'
        ],
        expectConfigCmdArgs: [
          'certs',
          'remove',
          'test.com',
          '--config',
          mockDefs.testConfig,
          '--yes'
        ]
      },
      {
        name: 'config.show',
        noOptionFn: async (fly) => fly.config.show(),
        appOptionFn: async (fly) => fly.config.show({ app: mockDefs.testApp }),
        configOptionFn: async (fly) =>
          fly.config.show({ config: mockDefs.testConfig }),
        expectAppCmdArgs: ['config', 'show', '--app', mockDefs.testApp],
        expectConfigCmdArgs: ['config', 'show', '--config', mockDefs.testConfig]
      },
      {
        name: 'secrets.set',
        noOptionFn: async (fly) => fly.secrets.set({ TEST_SECRET: 'value' }),
        appOptionFn: async (fly) =>
          fly.secrets.set({ TEST_SECRET: 'value' }, { app: mockDefs.testApp }),
        configOptionFn: async (fly) =>
          fly.secrets.set(
            { TEST_SECRET: 'value' },
            { config: mockDefs.testConfig }
          ),
        expectAppCmdArgs: [
          'secrets',
          'set',
          '--app',
          mockDefs.testApp,
          'TEST_SECRET=value'
        ],
        expectConfigCmdArgs: [
          'secrets',
          'set',
          '--config',
          mockDefs.testConfig,
          'TEST_SECRET=value'
        ]
      },
      {
        name: 'secrets.list',
        noOptionFn: async (fly) => fly.secrets.list(),
        appOptionFn: async (fly) => fly.secrets.list({ app: mockDefs.testApp }),
        configOptionFn: async (fly) =>
          fly.secrets.list({ config: mockDefs.testConfig }),
        expectAppCmdArgs: [
          'secrets',
          'list',
          '--app',
          mockDefs.testApp,
          '--json'
        ],
        expectConfigCmdArgs: [
          'secrets',
          'list',
          '--config',
          mockDefs.testConfig,
          '--json'
        ]
      },
      {
        name: 'secrets.unset',
        noOptionFn: async (fly) => fly.secrets.unset('TEST_SECRET'),
        appOptionFn: async (fly) =>
          fly.secrets.unset('TEST_SECRET', { app: mockDefs.testApp }),
        configOptionFn: async (fly) =>
          fly.secrets.unset('TEST_SECRET', { config: mockDefs.testConfig }),
        expectAppCmdArgs: [
          'secrets',
          'unset',
          '--app',
          mockDefs.testApp,
          'TEST_SECRET'
        ],
        expectConfigCmdArgs: [
          'secrets',
          'unset',
          '--config',
          mockDefs.testConfig,
          'TEST_SECRET'
        ]
      },
      {
        name: 'status',
        noOptionFn: async (fly) => fly.status(),
        appOptionFn: async (fly) => fly.status({ app: mockDefs.testApp }),
        configOptionFn: async (fly) =>
          fly.status({ config: mockDefs.testConfig }),
        expectAppCmdArgs: ['status', '--app', mockDefs.testApp, '--json'],
        expectConfigCmdArgs: [
          'status',
          '--config',
          mockDefs.testConfig,
          '--json'
        ]
      },
      {
        name: 'statusExtended - certs',
        noOptionFn: async (fly) => fly.statusExtended(),
        appOptionFn: async (fly) =>
          fly.statusExtended({ app: mockDefs.testApp }),
        configOptionFn: async (fly) =>
          fly.statusExtended({ config: mockDefs.testConfig }),
        expectAppCmdArgs: [
          'certs',
          'list',
          '--app',
          mockDefs.testApp,
          '--json'
        ],
        expectConfigCmdArgs: [
          'certs',
          'list',
          '--config',
          mockDefs.testConfig,
          '--json'
        ]
      },
      {
        name: 'statusExtended - secrets',
        noOptionFn: async (fly) => fly.statusExtended(),
        appOptionFn: async (fly) =>
          fly.statusExtended({ app: mockDefs.testApp }),
        configOptionFn: async (fly) =>
          fly.statusExtended({ config: mockDefs.testConfig }),
        expectAppCmdArgs: [
          'secrets',
          'list',
          '--app',
          mockDefs.testApp,
          '--json'
        ],
        expectConfigCmdArgs: [
          'secrets',
          'list',
          '--config',
          mockDefs.testConfig,
          '--json'
        ]
      }
    ];

    for (const test of testMatrix) {
      describe(test.name, () => {
        it('should have --app flag when app is provided to constructor', async () => {
          const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
          await test.noOptionFn(fly);
          assertSpawn('exact', test.expectAppCmdArgs);
        });

        it('should have --app flag when app is provided to function', async () => {
          const fly = new Fly(mockFlyConfig);
          await test.appOptionFn(fly);
          assertSpawn('exact', test.expectAppCmdArgs);
        });

        it('should have --config flag when config is provided to constructor', async () => {
          const fly = new Fly({
            ...mockFlyConfig,
            config: mockDefs.testConfig
          });
          await test.noOptionFn(fly);
          assertSpawn('exact', test.expectConfigCmdArgs);
        });

        it('should have --config flag when config is provided to function', async () => {
          const fly = new Fly(mockFlyConfig);
          await test.configOptionFn(fly);
          assertSpawn('exact', test.expectConfigCmdArgs);
        });
      });
    }
  });

  describe('apps', () => {
    it('should create application on personal organization with a generated name by default', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.apps.create();

      assertSpawn('exact', [
        'apps',
        'create',
        '--generate-name',
        '--org',
        'personal',
        '--json'
      ]);
    });

    it('should create application with a provided name', async () => {
      const fly = new Fly(mockFlyConfig);
      const { name } = await fly.apps.create({ app: mockDefs.newApp });

      expect(name).toBe(mockDefs.newApp);
      assertSpawn('exact', [
        'apps',
        'create',
        mockDefs.newApp,
        '--org',
        'personal',
        '--json'
      ]);
    });

    it('should create application for a custom organization', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.apps.create({ org: mockDefs.org });

      assertSpawn('exact', [
        'apps',
        'create',
        '--generate-name',
        '--org',
        mockDefs.org,
        '--json'
      ]);
    });

    it('should destroy application', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.apps.destroy(mockDefs.testApp);

      assertSpawn('exact', ['apps', 'destroy', mockDefs.testApp, '--yes']);
    });

    it('should auto-confirm destruction', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.apps.destroy(mockDefs.testApp);

      assertSpawn('exact', ['apps', 'destroy', mockDefs.testApp, '--yes']);
    });

    it('should detach from postgres cluster when app is attached', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.apps.destroy(mockDefs.testApp);

      assertSpawn(
        'exact',
        [
          'postgres',
          'detach',
          mockDefs.postgresAttached,
          '--app',
          mockDefs.testApp
        ],
        { prompt: expect.any(Function) }
      );
    });

    it('should not detach from postgres cluster when app is not attached', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.apps.destroy(mockDefs.newApp);

      assertSpawn('not', ['postgres', 'detach']);
    });

    it('should return no detach failures when the detach succeeds', async () => {
      const fly = new Fly(mockFlyConfig);
      const response = await fly.apps.destroy(mockDefs.testApp, {
        allowDetachFailure: true
      });

      expect(response).toEqual({ detachFailures: [] });
    });

    it('should throw and not destroy when the detach fails', async () => {
      mockSpawnPty.mockRejectedValueOnce(
        new Error('no 6pn ips founds for pg-preview app')
      );
      const fly = new Fly(mockFlyConfig);

      await expect(fly.apps.destroy(mockDefs.testApp)).rejects.toThrow(
        /no 6pn ips founds/
      );
      assertSpawn('not', ['apps', 'destroy']);
    });

    it('should destroy anyway and return the failure when the detach fails and failure is allowed', async () => {
      mockSpawnPty.mockRejectedValueOnce(
        new Error('no 6pn ips founds for pg-preview app')
      );
      const fly = new Fly(mockFlyConfig);
      const response = await fly.apps.destroy(mockDefs.testApp, {
        allowDetachFailure: true
      });

      assertSpawn('exact', ['apps', 'destroy', mockDefs.testApp, '--yes']);
      expect(response).toEqual({
        detachFailures: [
          {
            cluster: mockDefs.postgresAttached,
            error: expect.stringContaining(
              'no 6pn ips founds for pg-preview app'
            )
          }
        ]
      });
      expect(mockConsoleInfo).toHaveBeenCalledWith(
        expect.stringMatching(/Failed to detach Postgres cluster/)
      );
    });

    it('should throw when the destroy fails even when detach failure is allowed', async () => {
      setupFlyMocks([
        {
          cmdMatch: /apps destroy/,
          resolveOrReject: 'reject',
          output: 'destroy failed'
        }
      ]);
      const fly = new Fly(mockFlyConfig);

      await expect(
        fly.apps.destroy(mockDefs.testApp, { allowDetachFailure: true })
      ).rejects.toThrow(/destroy failed/);
    });

    it('should list applications', async () => {
      const fly = new Fly(mockFlyConfig);
      const response = await fly.apps.list();

      assertSpawn('exact', ['apps', 'list', '--json']);
      expect(response).toEqual(mockAppsListResponse);
    });
  });

  describe('certs', () => {
    // Note! `certs list` is already tested in the extensive test matrix
    it('should add certificate', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.certs.add('test.com');

      assertSpawn('exact', [
        'certs',
        'add',
        'test.com',
        '--app',
        mockDefs.testApp,
        '--json'
      ]);
    });

    it('should remove certificate', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.certs.remove('test.com');

      assertSpawn('exact', [
        'certs',
        'remove',
        'test.com',
        '--app',
        mockDefs.testApp,
        '--yes'
      ]);
    });

    it('should auto-confirm removal', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.certs.remove('test.com');

      assertSpawn('exact', [
        'certs',
        'remove',
        'test.com',
        '--app',
        mockDefs.testApp,
        '--yes'
      ]);
    });

    it('should list certificates for instance app', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      const response = await fly.certs.list();

      assertSpawn('exact', [
        'certs',
        'list',
        '--app',
        mockDefs.testApp,
        '--json'
      ]);
      expect(response).toEqual(mockListCertForAppResponse);
    });

    it('should list certificates for an app', async () => {
      const fly = new Fly(mockFlyConfig);
      const response = await fly.certs.list({ app: mockDefs.testApp });

      assertSpawn('exact', [
        'certs',
        'list',
        '--app',
        mockDefs.testApp,
        '--json'
      ]);
      expect(response).toEqual(mockListCertForAppResponse);
    });

    it('should list certificates for all apps', async () => {
      const fly = new Fly(mockFlyConfig);
      const response = await fly.certs.list('all');

      assertSpawn('exact', [
        'certs',
        'list',
        '--app',
        mockListCertForAllResponse[0].app,
        '--json'
      ]);
      assertSpawn('exact', [
        'certs',
        'list',
        '--app',
        mockListCertForAllResponse[1].app,
        '--json'
      ]);
      expect(response).toEqual(mockListCertForAllResponse);
    });

    it('should read the certificate state from flyctl 0.5 output', async () => {
      setupFlyMocks([
        {
          cmdMatch: /certs list --app test-app/,
          resolveOrReject: 'resolve',
          output: JSON.stringify([
            {
              hostname: 'test.io',
              status: 'Ready',
              created_at: '2026-10-08T21:49:45.152Z',
              configured: true
            }
          ])
        }
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });

      expect(await fly.certs.list()).toEqual([
        {
          hostname: 'test.io',
          clientStatus: 'Ready',
          createdAt: '2026-10-08T21:49:45.152Z'
        }
      ]);
    });
  });

  describe('ips', () => {
    // The defect this exists for: an app with no address deploys green and
    // answers nothing, so the allocation has to be driven by us
    it('should allocate both addresses when the app has none', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.ips.ensure();

      assertSpawn('exact', [
        'ips',
        'allocate-v4',
        '--shared',
        '--app',
        mockDefs.testApp,
        '--yes'
      ]);
      assertSpawn('exact', ['ips', 'allocate-v6', '--app', mockDefs.testApp]);
    });

    // `allocate-v6` has no such flag and fails with `unknown flag: --yes`,
    // while `allocate-v4` needs it because a dedicated v4 prompts. The
    // asymmetry looks like an oversight and gets tidied away without this
    it('should not auto-confirm the v6 allocation', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.ips.ensure();

      const v6Call = mockSpawn.mock.calls.find((call) =>
        call[1].includes('allocate-v6')
      );

      expect(v6Call?.[1]).not.toContain('--yes');
      expect(v6Call?.[1]).not.toContain('--auto-confirm');
    });

    // Runs on every deploy, not only on create, so it has to be a no-op for
    // the apps that already hold their addresses
    it('should allocate nothing when the app already has both', async () => {
      setupFlyMocks([
        {
          cmdMatch: /ips list --app .*/,
          resolveOrReject: 'resolve',
          output: JSON.stringify(mockListIpResponse)
        }
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.ips.ensure();

      assertSpawn('not', ['ips', 'allocate-v4']);
      assertSpawn('not', ['ips', 'allocate-v6']);
    });

    it('should allocate only what is missing', async () => {
      setupFlyMocks([
        {
          cmdMatch: /ips list --app .*/,
          resolveOrReject: 'resolve',
          output: JSON.stringify(
            mockListIpResponse.filter((ip) => ip.type === 'v6')
          )
        }
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.ips.ensure();

      assertSpawn('some', ['ips', 'allocate-v4', '--shared']);
      assertSpawn('not', ['ips', 'allocate-v6']);
    });

    // A dedicated v4 is billed, so the flag is not optional
    it('should never request a dedicated v4', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.ips.ensure();

      const v4Call = mockSpawn.mock.calls.find((call) =>
        call[1].includes('allocate-v4')
      );
      expect(v4Call?.[1]).toContain('--shared');
    });

    it('should accept a dedicated v4 as satisfying the v4 need', async () => {
      setupFlyMocks([
        {
          cmdMatch: /ips list --app .*/,
          resolveOrReject: 'resolve',
          output: JSON.stringify([
            { ...mockListIpResponse[1], type: 'v4', address: '1.2.3.4' }
          ])
        }
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.ips.ensure();

      assertSpawn('not', ['ips', 'allocate-v4']);
      assertSpawn('some', ['ips', 'allocate-v6']);
    });

    it('should list the addresses an app holds', async () => {
      setupFlyMocks([
        {
          cmdMatch: /ips list --app .*/,
          resolveOrReject: 'resolve',
          output: JSON.stringify(mockListIpResponse)
        }
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });

      await expect(fly.ips.list()).resolves.toEqual(mockListIpResponse);
    });

    // Fly answers in PascalCase; the raw shape has to survive the transform
    it('should read the raw PascalCase response', async () => {
      setupFlyMocks([
        {
          cmdMatch: /ips list --app .*/,
          resolveOrReject: 'resolve',
          output: JSON.stringify([
            {
              ID: '',
              Address: '66.241.125.38',
              Type: 'shared_v4',
              Region: '',
              CreatedAt: '0001-01-01T00:00:00Z'
            }
          ])
        }
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });

      await expect(fly.ips.list()).resolves.toEqual([
        {
          id: '',
          address: '66.241.125.38',
          type: 'shared_v4',
          region: '',
          createdAt: '0001-01-01T00:00:00Z'
        }
      ]);
    });
  });

  describe('config', () => {
    it('should show config for instance config', async () => {
      const fly = new Fly({ ...mockFlyConfig, config: mockDefs.testConfig });
      const response = await fly.config.show();

      assertSpawn('exact', ['config', 'show', '--config', mockDefs.testConfig]);
      expect(response).toEqual(mockShowConfigResponse(mockDefs.testApp));
    });

    it('should show config for an app', async () => {
      const fly = new Fly(mockFlyConfig);
      const response = await fly.config.show({ config: mockDefs.testConfig });

      assertSpawn('exact', ['config', 'show', '--config', mockDefs.testConfig]);
      expect(response).toEqual(mockShowConfigResponse(mockDefs.testApp));
    });

    it('should show config for local config file', async () => {
      const fly = new Fly(mockFlyConfig);
      const response = await fly.config.show({
        config: mockDefs.testConfig,
        local: true
      });

      assertSpawn('exact', [
        'config',
        'show',
        '--config',
        mockDefs.testConfig,
        '--local'
      ]);
      expect(response).toEqual(mockShowConfigResponse(mockDefs.testApp));
    });

    it('should throw error when command fails', async () => {
      const fly = new Fly(mockFlyConfig);
      await expect(
        fly.config.show({ config: mockDefs.unknownConfig })
      ).rejects.toThrow();
    });

    it('should throw error when local config file does not exist', async () => {
      mockExistsSync.mockReturnValue(false);
      const fly = new Fly(mockFlyConfig);
      await expect(
        fly.config.show({ config: mockDefs.unknownConfig, local: true })
      ).rejects.toThrow(
        `Config file '${mockDefs.unknownConfig}' does not exist`
      );
    });

    it.each([
      [
        'an absolute config path as given',
        '/tmp/cdwr-fly-patch.toml',
        '/tmp/cdwr-fly-patch.toml'
      ],
      [
        'a relative config path against the working directory',
        'test/fly.toml',
        `${process.cwd()}/test/fly.toml`
      ]
    ])('should look up %s', async (_label, config, expected) => {
      mockExistsSync.mockReturnValue(true);
      const fly = new Fly(mockFlyConfig);
      await fly.config.show({ config, local: true }).catch(() => null);
      expect(mockExistsSync).toHaveBeenCalledWith(expected);
    });

    it('should save remote config to local file', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.config.save({
        app: mockDefs.testApp,
        config: 'fly.remote.toml'
      });

      assertSpawn('exact', [
        'config',
        'save',
        '--app',
        mockDefs.testApp,
        '--config',
        'fly.remote.toml',
        '--yes'
      ]);
    });

    it('should request json output for a .json config path', async () => {
      // flyctl stopped inferring the output format from the path's
      // extension — this is what makes a `.json` path still work
      const fly = new Fly(mockFlyConfig);
      await fly.config.save({
        app: mockDefs.testApp,
        config: 'fly.remote.json'
      });

      assertSpawn('exact', [
        'config',
        'save',
        '--app',
        mockDefs.testApp,
        '--config',
        'fly.remote.json',
        '--json',
        '--yes'
      ]);
    });

    it('should request yaml output for a .yaml config path', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.config.save({
        app: mockDefs.testApp,
        config: 'fly.remote.yaml'
      });

      assertSpawn('exact', [
        'config',
        'save',
        '--app',
        mockDefs.testApp,
        '--config',
        'fly.remote.yaml',
        '--yaml',
        '--yes'
      ]);
    });

    it('seeds a parseable file before saving, since flyctl refuses to write to a path that is not already there', async () => {
      mockExistsSync.mockReturnValue(false);

      const fly = new Fly(mockFlyConfig);
      await fly.config.save({
        app: mockDefs.testApp,
        config: 'new/fly.remote.json'
      });

      expect(mockMkdirSync).toHaveBeenCalledWith('new', { recursive: true });
      expect(mockWriteFileSync).toHaveBeenCalledWith(
        'new/fly.remote.json',
        '{}'
      );
    });

    it('does not overwrite a config that is already there', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.config.save({
        app: mockDefs.testApp,
        config: 'fly.remote.toml'
      });

      expect(mockMkdirSync).not.toHaveBeenCalled();
      expect(mockWriteFileSync).not.toHaveBeenCalled();
    });
  });

  describe('deploy', () => {
    it('should require config', async () => {
      const fly = new Fly(mockFlyConfig);
      await expect(fly.deploy({ app: mockDefs.newApp })).rejects.toThrow(
        'Fly config file must be provided to options or class instance, unable to deploy'
      );
    });

    it('should accept config from class instance', async () => {
      const fly = new Fly({ ...mockFlyConfig, config: mockDefs.testConfig });
      await expect(fly.deploy({ app: mockDefs.newApp })).resolves.not.toThrow();
    });

    it('should accept config from options', async () => {
      const fly = new Fly(mockFlyConfig);
      await expect(
        fly.deploy({ app: mockDefs.newApp, config: mockDefs.testConfig })
      ).resolves.not.toThrow();
    });

    it('should throw error when config does not exist', async () => {
      mockExistsSync.mockReturnValue(false);
      const fly = new Fly(mockFlyConfig);
      await expect(
        fly.deploy({ app: mockDefs.newApp, config: mockDefs.testConfig })
      ).rejects.toThrow(`Config file '${mockDefs.testConfig}' does not exist`);
    });

    it('should create new app when it does not exist', async () => {
      const fly = new Fly(mockFlyConfig);
      const response = await fly.deploy({
        app: mockDefs.newApp,
        config: mockDefs.testConfig,
        org: mockDefs.org
      });

      assertSpawn('exact', [
        'apps',
        'create',
        mockDefs.newApp,
        '--org',
        mockDefs.org,
        '--json'
      ]);
      expect(response).toEqual({
        app: mockDefs.newApp,
        hostname: `${mockDefs.newApp}.fly.dev`,
        url: `https://${mockDefs.newApp}.fly.dev`
      });
    });

    it('should not blank a secret whose value is empty', async () => {
      const fly = new Fly(mockFlyConfig);

      // `KEY=${{ secrets.RENAMED }}` renders as `KEY=`, and an app already
      // running with a good value must keep it
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        secrets: { [mockDefs.testSecret]: '', NEW_SECRET: 'value' }
      });

      assertSpawn('exact', [
        'secrets',
        'set',
        '--app',
        mockDefs.testApp,
        '--stage',
        'NEW_SECRET=value'
      ]);
    });

    it('should not list secrets when deploying', async () => {
      const fly = new Fly(mockFlyConfig);

      // The listing only ever told the deploy which secrets to skip. Nothing
      // is skipped now, so an existing app costs one api call less
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        secrets: { NEW_SECRET: 'value' }
      });

      assertSpawn('not', ['secrets', 'list']);
    });

    it('should attach to postgres cluster when not attached to the app', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        postgres: mockDefs.postgresNotAttached
      });

      assertSpawn('exact', [
        'postgres',
        'attach',
        mockDefs.postgresNotAttached,
        '--app',
        mockDefs.testApp,
        '--yes'
      ]);
    });

    it('should attach to postgres cluster with database name when provided', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        postgres: mockDefs.postgresNotAttached,
        databaseName: 'shared_db_name'
      });

      assertSpawn('exact', [
        'postgres',
        'attach',
        mockDefs.postgresNotAttached,
        '--app',
        mockDefs.testApp,
        '--database-name',
        'shared_db_name',
        '--yes'
      ]);
    });

    it('should not attach to postgres cluster when already attached', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        postgres: mockDefs.postgresAttached
      });

      assertSpawn('not', ['postgres', 'attach']);
    });

    it('should not attach to postgres cluster when already attached even with database name', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        postgres: mockDefs.postgresAttached,
        databaseName: 'shared_db_name'
      });

      assertSpawn('not', ['postgres', 'attach']);
    });

    it('should keep the tail of a long streamed deploy failure with the command context', async () => {
      // Run the real spawn so the rejection is the one the build action sees
      const actual = await vi.importActual<
        typeof import('@codeware/shared/util/misc')
      >('@codeware/shared/util/misc');
      const base = mockSpawn.getMockImplementation();
      mockSpawn.mockImplementation((command, args, options) =>
        args[0] === 'deploy'
          ? actual.spawn(
              process.execPath,
              [
                '-e',
                "for (let i = 1; i <= 30; i++) console.error('line ' + i); process.exit(3);"
              ],
              options
            )
          : base!(command, args, options)
      );
      const stderrWrite = vi
        .spyOn(process.stderr, 'write')
        .mockImplementation(() => true);

      try {
        const fly = new Fly({
          ...mockFlyConfig,
          logger: { ...mockFlyConfig.logger, streamToConsole: true }
        });
        const error = await fly
          .deploy({ app: mockDefs.testApp, config: mockDefs.testConfig })
          .catch((e: Error) => e);

        expect(error).toBeInstanceOf(Error);
        const { message } = error as Error;
        expect(message).toContain('Command failed: flyctl deploy');
        expect(message).toContain('last 20 lines; the full output is above');
        expect(message).toContain('line 30');
        expect(message).not.toContain('line 1\n');
        // The full output stays on the SpawnError behind both wrappers
        const spawnError = (error as Error & { cause?: { cause?: unknown } })
          .cause?.cause as { stderr?: string } | undefined;
        expect(spawnError?.stderr).toContain('line 1\n');
        expect(spawnError?.stderr).toContain('line 30');
      } finally {
        stderrWrite.mockRestore();
      }
    });

    it('should not automatically deploy when secrets are set for the app', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        secrets: { NEW_SECRET: 'value' }
      });

      assertSpawn('exact', [
        'secrets',
        'set',
        '--app',
        mockDefs.testApp,
        '--stage',
        'NEW_SECRET=value'
      ]);
    });

    it('should stage a changed secret as well as a new one', async () => {
      const fly = new Fly(mockFlyConfig);

      // The app already holds `testSecret`. A deploy that set only what was
      // missing would strand a rotated value in the store it came from, which
      // is the whole of COD-426
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        secrets: {
          [mockDefs.testSecret]: 'new-value',
          NEW_SECRET: 'value'
        }
      });

      assertSpawn('exact', [
        'secrets',
        'set',
        '--app',
        mockDefs.testApp,
        '--stage',
        `${mockDefs.testSecret}=new-value`,
        'NEW_SECRET=value'
      ]);
    });

    it('should create app with name from provided config file and deploy with the same config', async () => {
      const fly = new Fly(mockFlyConfig);
      const response = await fly.deploy({
        config: mockDefs.newConfig
      });

      assertSpawn('exact', [
        'apps',
        'create',
        mockDefs.newApp,
        '--org',
        'personal',
        '--json'
      ]);
      assertSpawn('exact', [
        'deploy',
        '--app',
        mockDefs.newApp,
        '--config',
        mockDefs.newConfig,
        '--yes'
      ]);
      expect(response).toEqual({
        app: mockDefs.newApp,
        hostname: `${mockDefs.newApp}.fly.dev`,
        url: `https://${mockDefs.newApp}.fly.dev`
      });
    });

    describe('when a machine is reported mid-update', () => {
      const partialStatusRule = (app: string) => ({
        cmdMatch: new RegExp(`status --app ${app} --json`),
        resolveOrReject: 'resolve' as const,
        output: JSON.stringify(mockPartialStatusResponse(app))
      });

      it('should resolve with app, hostname and url', async () => {
        setupFlyMocks([partialStatusRule(mockDefs.testApp)]);
        const fly = new Fly(mockFlyConfig);

        await expect(
          fly.deploy({ app: mockDefs.testApp, config: mockDefs.testConfig })
        ).resolves.toEqual({
          app: mockDefs.testApp,
          hostname: `${mockDefs.testApp}.fly.dev`,
          url: `https://${mockDefs.testApp}.fly.dev`
        });
      });

      it('should find the existing app and not create it', async () => {
        setupFlyMocks([partialStatusRule(mockDefs.testApp)]);
        const fly = new Fly(mockFlyConfig);

        await fly.deploy({
          app: mockDefs.testApp,
          config: mockDefs.testConfig
        });

        assertSpawn('not', ['apps', 'create']);
        assertSpawn('some', ['deploy', '--app', mockDefs.testApp]);
      });
    });

    it('should create app with provided name and deploy with existing config', async () => {
      const fly = new Fly(mockFlyConfig);
      const response = await fly.deploy({
        app: mockDefs.newApp,
        config: mockDefs.testConfig
      });

      assertSpawn('exact', [
        'apps',
        'create',
        mockDefs.newApp,
        '--org',
        'personal',
        '--json'
      ]);
      assertSpawn('exact', [
        'deploy',
        '--app',
        mockDefs.newApp,
        '--config',
        mockDefs.testConfig,
        '--yes'
      ]);
      expect(response).toEqual({
        app: mockDefs.newApp,
        hostname: `${mockDefs.newApp}.fly.dev`,
        url: `https://${mockDefs.newApp}.fly.dev`
      });
    });

    it('should deploy to custom region', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        region: 'eu'
      });

      assertSpawn('exact', [
        'deploy',
        '--app',
        mockDefs.testApp,
        '--config',
        mockDefs.testConfig,
        '--region',
        'eu',
        '--yes'
      ]);
    });

    it('should set DEPLOY_ENV to environment', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        environment: 'production'
      });

      assertSpawn('exact', [
        'deploy',
        '--app',
        mockDefs.testApp,
        '--config',
        mockDefs.testConfig,
        '--env',
        'DEPLOY_ENV=production',
        '--yes'
      ]);
    });

    it('should set environment variables', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        env: {
          TEST_ENV: 'value',
          WITH_BACKSLASH: 'value\\with\\backslash',
          WITH_SPACE: 'value with space'
        }
      });

      assertSpawn('exact', [
        'deploy',
        '--app',
        mockDefs.testApp,
        '--config',
        mockDefs.testConfig,
        '--env',
        'TEST_ENV=value',
        '--env',
        'WITH_BACKSLASH=value\\\\with\\\\backslash',
        '--env',
        'WITH_SPACE=value\\ with\\ space',
        '--yes'
      ]);
    });

    it('should set build arguments', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        buildArgs: {
          NEXT_PUBLIC_API_URL: 'https://api.example.com',
          SENTRY_DSN: 'https://key@sentry.io/project',
          BUILD_ID: 'abc123'
        }
      });

      assertSpawn('exact', [
        'deploy',
        '--app',
        mockDefs.testApp,
        '--config',
        mockDefs.testConfig,
        '--build-arg',
        'NEXT_PUBLIC_API_URL=https://api.example.com',
        '--build-arg',
        'SENTRY_DSN=https://key@sentry.io/project',
        '--build-arg',
        'BUILD_ID=abc123',
        '--yes'
      ]);
    });

    it('should opt out of depot builder', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        optOutDepotBuilder: true
      });

      assertSpawn('exact', [
        'deploy',
        '--app',
        mockDefs.testApp,
        '--config',
        mockDefs.testConfig,
        '--depot=false',
        '--yes'
      ]);
    });

    it('should auto-confirm deployment', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig
      });

      assertSpawn('exact', [
        'deploy',
        '--app',
        mockDefs.testApp,
        '--config',
        mockDefs.testConfig,
        '--yes'
      ]);
    });

    it('should save remote config and use it when preferRemoteConfig is true and app exists', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        preferRemoteConfig: true
      });

      // Should save remote config first
      assertSpawn('exact', [
        'config',
        'save',
        '--app',
        mockDefs.testApp,
        '--config',
        `test/fly.${mockDefs.testApp}.toml`,
        '--yes'
      ]);

      // Then deploy with the remote config
      assertSpawn('exact', [
        'deploy',
        '--app',
        mockDefs.testApp,
        '--config',
        `test/fly.${mockDefs.testApp}.toml`,
        '--yes'
      ]);
    });

    it('should use local config when preferRemoteConfig is true but app does not exist', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.newApp,
        config: mockDefs.testConfig,
        preferRemoteConfig: true
      });

      // Should not save remote config for new app
      assertSpawn('not', ['config', 'save']);

      // Should deploy with local config
      assertSpawn('exact', [
        'deploy',
        '--app',
        mockDefs.newApp,
        '--config',
        mockDefs.testConfig,
        '--yes'
      ]);
    });

    it('should fallback to local config if remote save fails when preferRemoteConfig is true', async () => {
      // Mock config save to fail
      setupFlyMocks([
        {
          cmdMatch: /config save --app test-app/,
          resolveOrReject: 'reject',
          output: 'Failed to save remote config',
          calls: 1
        }
      ]);

      const fly = new Fly(mockFlyConfig);
      await fly.deploy({
        app: mockDefs.testApp,
        config: mockDefs.testConfig,
        preferRemoteConfig: true
      });

      // Should attempt to save remote config
      assertSpawn('some', ['config', 'save']);

      // Should deploy with local config as fallback
      assertSpawn('exact', [
        'deploy',
        '--app',
        mockDefs.testApp,
        '--config',
        mockDefs.testConfig,
        '--yes'
      ]);
    });

    describe('remote config without a build section', () => {
      const remoteConfigPath = `test/fly.${mockDefs.testApp}.toml`;

      /** A saved remote config without a build section, as `config save` writes it */
      const remoteWithoutBuild = `app = '${mockDefs.testApp}'\nprimary_region = 'arn'\n\n[http_service]\n  internal_port = 3000\n`;

      /** Mock the saved remote config and the local build section */
      const mockBuildSections = (
        remoteToml: string,
        local: Record<string, unknown> | undefined
      ) => {
        mockReadFileSync.mockReturnValueOnce(remoteToml);
        setupFlyMocks([
          {
            cmdMatch: /deploy .* --build-only/,
            resolveOrReject: 'resolve',
            output: `registry.fly.io/${mockDefs.testApp}:deployment-1`
          },
          {
            cmdMatch: /config show --config test\/fly\.toml/,
            resolveOrReject: 'resolve',
            output: JSON.stringify({
              ...mockShowConfigResponse(mockDefs.testApp),
              build: local
            })
          }
        ]);
      };

      it.each([
        { case: 'a build section', remoteToml: "[build]\n  image = 'x'\n" },
        { case: 'an empty build table', remoteToml: '[build]\n' },
        {
          case: 'only build args',
          remoteToml: "[build.args]\n  NODE_ENV = 'production'\n"
        }
      ])(
        'should deploy with a remote config holding $case as it is',
        async ({ remoteToml }) => {
          mockBuildSections(remoteToml, { dockerfile: 'Dockerfile' });

          const fly = new Fly(mockFlyConfig);
          await fly.deploy({
            app: mockDefs.testApp,
            config: mockDefs.testConfig,
            preferRemoteConfig: true
          });

          expect(mockAppendFileSync).not.toHaveBeenCalled();
          assertSpawn('exact', [
            'deploy',
            '--app',
            mockDefs.testApp,
            '--config',
            remoteConfigPath,
            '--yes'
          ]);
        }
      );

      it('should copy the local build section to the remote config and deploy with it', async () => {
        mockBuildSections(remoteWithoutBuild, {
          dockerfile: 'apps/cms/Dockerfile',
          build_target: 'runner',
          args: { NODE_ENV: 'production', 'APP "NAME"': 'cms\ttab' }
        });

        const fly = new Fly(mockFlyConfig);
        await fly.deploy({
          app: mockDefs.testApp,
          config: mockDefs.testConfig,
          preferRemoteConfig: true
        });

        expect(mockAppendFileSync).toHaveBeenCalledWith(
          remoteConfigPath,
          expect.any(String)
        );
        const appended = String(mockAppendFileSync.mock.calls[0][1]);
        expect(parseToml(`${remoteWithoutBuild}${appended}`)).toMatchObject({
          app: mockDefs.testApp,
          build: {
            dockerfile: 'apps/cms/Dockerfile',
            'build-target': 'runner',
            args: { NODE_ENV: 'production', 'APP "NAME"': 'cms\ttab' }
          }
        });
        assertSpawn('exact', [
          'deploy',
          '--app',
          mockDefs.testApp,
          '--config',
          remoteConfigPath,
          '--yes'
        ]);
      });

      it('should copy the build section for a build only deploy', async () => {
        mockBuildSections(remoteWithoutBuild, { dockerfile: 'Dockerfile' });

        const fly = new Fly(mockFlyConfig);
        await fly.deploy({
          app: mockDefs.testApp,
          config: mockDefs.testConfig,
          preferRemoteConfig: true,
          buildOnly: true
        });

        expect(mockAppendFileSync).toHaveBeenCalledWith(
          remoteConfigPath,
          '\n[build]\n  dockerfile = "Dockerfile"\n'
        );
        assertSpawn('some', [
          'deploy',
          '--config',
          remoteConfigPath,
          '--build-only'
        ]);
      });

      it.each([
        {
          case: 'the local build section holds a list',
          local: { builder: 'paketobuildpacks/builder', buildpacks: ['a'] }
        },
        {
          case: 'the local build section holds an unknown key',
          local: { dockerfile: 'Dockerfile', compressionLevel: '7' }
        },
        {
          case: 'a local build value holds a raw DEL',
          local: { dockerfile: 'Docker\u007ffile' }
        },
        {
          case: 'the local config has no build section either',
          local: undefined
        }
      ])(
        'should deploy with the local config when $case',
        async ({ local }) => {
          mockBuildSections(remoteWithoutBuild, local);

          const fly = new Fly(mockFlyConfig);
          await fly.deploy({
            app: mockDefs.testApp,
            config: mockDefs.testConfig,
            preferRemoteConfig: true
          });

          expect(mockAppendFileSync).not.toHaveBeenCalled();
          assertSpawn('exact', [
            'deploy',
            '--app',
            mockDefs.testApp,
            '--config',
            mockDefs.testConfig,
            '--yes'
          ]);
        }
      );
    });
  });

  describe('transient failures', () => {
    const deployOptions = {
      app: mockDefs.testApp,
      config: mockDefs.testConfig
    };

    /** The number of times a command was spawned, matched on its leading args */
    const spawnCount = (...lead: Array<string>) =>
      mockSpawn.mock.calls.filter((call) =>
        lead.every((arg, i) => call[1][i] === arg)
      ).length;

    /** Make a command fail for its first `times` runs, then behave as mocked */
    const failCommand = (lead: Array<string>, error: Error, times: number) => {
      const base = mockSpawn.getMockImplementation()!;
      let left = times;
      mockSpawn.mockImplementation((command, args, options) =>
        lead.every((arg, i) => args[i] === arg) && left-- > 0
          ? (Promise.reject(error) as ReturnType<typeof spawn>)
          : base(command, args, options)
      );
    };

    const spawnError = (stderr: string) =>
      new SpawnError(`flyctl failed\n${stderr}`, {
        exitCode: 1,
        stdout: '',
        stderr
      });

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should retry a deploy that ran out of capacity and succeed', async () => {
      failCommand(
        ['deploy'],
        spawnError('Error: no capacity available in arn'),
        1
      );
      const fly = new Fly(mockFlyConfig);

      const result = fly.deploy(deployOptions);
      await vi.advanceTimersByTimeAsync(10_000);

      await expect(result).resolves.toEqual({
        app: mockDefs.testApp,
        hostname: `${mockDefs.testApp}.fly.dev`,
        url: `https://${mockDefs.testApp}.fly.dev`
      });
      expect(spawnCount('deploy')).toBe(2);
      expect(mockConsoleInfo).toHaveBeenCalledWith(
        expect.stringContaining(
          'Transient Fly error (no capacity available), retrying in 10s (attempt 2 of 3): flyctl deploy'
        )
      );
    });

    it.each([
      ['no capacity available in arn', 'no capacity available'],
      ['rpc error: DEADLINE_EXCEEDED', 'builder deadline exceeded'],
      [
        'timed out connecting to machine 1234',
        'timed out connecting to machine'
      ],
      ['HTTP 503 Service Unavailable', 'Fly API 503']
    ])('should recognise "%s" as transient', async (stderr, cause) => {
      failCommand(['ips', 'list'], spawnError(stderr), 1);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });

      const result = fly.ips.list();
      await vi.advanceTimersByTimeAsync(10_000);

      await expect(result).resolves.toEqual([]);
      expect(spawnCount('ips', 'list')).toBe(2);
      expect(mockConsoleInfo).toHaveBeenCalledWith(
        expect.stringContaining(`Transient Fly error (${cause})`)
      );
    });

    it('should recognise a transient error in a plain error message', async () => {
      failCommand(['ips', 'list'], new Error('no capacity available'), 1);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });

      const result = fly.ips.list();
      await vi.advanceTimersByTimeAsync(10_000);

      await expect(result).resolves.toEqual([]);
      expect(spawnCount('ips', 'list')).toBe(2);
    });

    it('should not retry a deploy that fails for any other reason', async () => {
      failCommand(['deploy'], spawnError('Error: app not found'), 5);
      const fly = new Fly(mockFlyConfig);

      await expect(fly.deploy(deployOptions)).rejects.toThrow('app not found');

      expect(spawnCount('deploy')).toBe(1);
    });

    it('should give up after three attempts, waiting 10s and then 30s', async () => {
      failCommand(
        ['deploy'],
        spawnError('Error: no capacity available in arn'),
        10
      );
      const fly = new Fly(mockFlyConfig);

      const result = fly.deploy(deployOptions);
      const assertion = expect(result).rejects.toThrow('no capacity available');

      await vi.advanceTimersByTimeAsync(9_999);
      expect(spawnCount('deploy')).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(spawnCount('deploy')).toBe(2);

      await vi.advanceTimersByTimeAsync(29_999);
      expect(spawnCount('deploy')).toBe(2);
      await vi.advanceTimersByTimeAsync(1);
      await assertion;

      expect(spawnCount('deploy')).toBe(3);
      expect(mockConsoleInfo).toHaveBeenCalledWith(
        expect.stringContaining('retrying in 30s (attempt 3 of 3)')
      );
    });

    it('should not retry creating an app', async () => {
      failCommand(
        ['apps', 'create'],
        spawnError('Error: no capacity available in arn'),
        5
      );
      const fly = new Fly(mockFlyConfig);

      await expect(fly.apps.create({ app: mockDefs.newApp })).rejects.toThrow(
        'no capacity available'
      );

      expect(spawnCount('apps', 'create')).toBe(1);
    });

    describe('app lookup before a deploy', () => {
      const newAppOptions = {
        app: mockDefs.newApp,
        config: mockDefs.testConfig
      };
      const streamError = spawnError(
        'Error: stream error: stream ID 3; INTERNAL_ERROR; received from peer'
      );

      it('should retry a failing lookup, then throw the real error without creating the app', async () => {
        failCommand(['status'], streamError, 10);
        const fly = new Fly(mockFlyConfig);

        const assertion = expect(fly.deploy(newAppOptions)).rejects.toThrow(
          'INTERNAL_ERROR'
        );
        await vi.advanceTimersByTimeAsync(40_000);
        await assertion;

        expect(spawnCount('status')).toBe(3);
        expect(spawnCount('apps', 'create')).toBe(0);
        expect(spawnCount('deploy')).toBe(0);
        expect(mockConsoleInfo).toHaveBeenCalledWith(
          expect.stringContaining(
            'App lookup failed, retrying in 30s (attempt 3 of 3)'
          )
        );
      });

      it('should update the existing app when a retried lookup succeeds', async () => {
        failCommand(['status'], streamError, 1);
        const fly = new Fly(mockFlyConfig);

        const result = fly.deploy({
          app: mockDefs.testApp,
          config: mockDefs.testConfig
        });
        await vi.advanceTimersByTimeAsync(10_000);

        await expect(result).resolves.toMatchObject({ app: mockDefs.testApp });
        expect(spawnCount('apps', 'create')).toBe(0);
        expect(spawnCount('deploy')).toBe(1);
      });

      it.each([
        'Error: app not found',
        'Error: Could not find App "new-app"',
        'Error: failed to get app: 404 Not Found'
      ])('should create the app at once on "%s"', async (stderr) => {
        // Found once created, so only the failure below says not found
        setupFlyMocks([
          {
            cmdMatch: /status --app new-app --json/,
            resolveOrReject: 'resolve',
            output: JSON.stringify(mockStatusResponse(mockDefs.newApp))
          }
        ]);
        failCommand(['status'], spawnError(stderr), 1);
        const fly = new Fly(mockFlyConfig);

        await expect(fly.deploy(newAppOptions)).resolves.toMatchObject({
          app: mockDefs.newApp
        });

        expect(spawnCount('apps', 'create')).toBe(1);
      });

      it('should not read a bare 404 as not found', async () => {
        failCommand(['status'], spawnError('Error: upstream answered 404'), 10);
        const fly = new Fly(mockFlyConfig);

        const assertion = expect(fly.deploy(newAppOptions)).rejects.toThrow(
          'upstream answered 404'
        );
        await vi.advanceTimersByTimeAsync(40_000);
        await assertion;

        expect(spawnCount('apps', 'create')).toBe(0);
      });

      // The machine-state poll keeps reading a failed lookup as null:
      // 'keeps polling when a status call fails' under machines.restart
    });

    it('should retry staged secrets', async () => {
      failCommand(
        ['secrets', 'set'],
        spawnError('Error: no capacity available in arn'),
        1
      );
      const fly = new Fly(mockFlyConfig);

      const result = fly.secrets.set(
        { NEW_SECRET: 'value' },
        { app: mockDefs.testApp, stage: true }
      );
      await vi.advanceTimersByTimeAsync(10_000);

      await expect(result).resolves.toBeUndefined();
      expect(spawnCount('secrets', 'set')).toBe(2);
    });

    it('should not retry secrets that are set without staging', async () => {
      failCommand(
        ['secrets', 'set'],
        spawnError('Error: no capacity available in arn'),
        5
      );
      const fly = new Fly(mockFlyConfig);

      await expect(
        fly.secrets.set({ NEW_SECRET: 'value' }, { app: mockDefs.testApp })
      ).rejects.toThrow('no capacity available');

      expect(spawnCount('secrets', 'set')).toBe(1);
    });

    it('should judge a deploy by its final error, not an earlier transient line', async () => {
      failCommand(
        ['deploy'],
        spawnError(
          'timed out connecting to machine 1234\nretrying\nError: health checks failed'
        ),
        5
      );
      const fly = new Fly(mockFlyConfig);

      const assertion = expect(fly.deploy(deployOptions)).rejects.toThrow(
        'health checks failed'
      );
      await vi.advanceTimersByTimeAsync(60_000);
      await assertion;

      expect(spawnCount('deploy')).toBe(1);
    });

    it('should not retry on a transient pattern found only in stdout', async () => {
      failCommand(
        ['deploy'],
        new SpawnError('flyctl failed', {
          exitCode: 1,
          stdout: 'no capacity available in arn',
          stderr: 'Error: app not found'
        }),
        5
      );
      const fly = new Fly(mockFlyConfig);

      const assertion = expect(fly.deploy(deployOptions)).rejects.toThrow(
        'flyctl failed'
      );
      await vi.advanceTimersByTimeAsync(60_000);
      await assertion;

      expect(spawnCount('deploy')).toBe(1);
    });

    it('should not retry an address allocation', async () => {
      setupFlyMocks([
        {
          cmdMatch: /ips list --app .*/,
          resolveOrReject: 'resolve',
          output: JSON.stringify(
            mockListIpResponse.filter((ip) => ip.type !== 'v6')
          )
        }
      ]);
      failCommand(
        ['ips', 'allocate-v6'],
        spawnError('Error: no capacity available in arn'),
        5
      );
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });

      const assertion = expect(fly.ips.ensure()).rejects.toThrow(
        'no capacity available'
      );
      await vi.advanceTimersByTimeAsync(60_000);
      await assertion;

      expect(spawnCount('ips', 'allocate-v6')).toBe(1);
    });

    it('should list once and allocate nothing when both addresses are held', async () => {
      setupFlyMocks([
        {
          cmdMatch: /ips list --app .*/,
          resolveOrReject: 'resolve',
          output: JSON.stringify(mockListIpResponse)
        }
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });

      await expect(fly.ips.ensure()).resolves.toEqual(mockListIpResponse);

      expect(spawnCount('ips', 'list')).toBe(1);
      expect(spawnCount('ips', 'allocate-v4')).toBe(0);
      expect(spawnCount('ips', 'allocate-v6')).toBe(0);
    });

    it('should not touch addresses for a config that serves nothing', async () => {
      setupFlyMocks([
        {
          cmdMatch: /config show/,
          resolveOrReject: 'resolve',
          output: JSON.stringify({
            app: mockDefs.testApp,
            primaryRegion: 'arn',
            build: { dockerfile: 'Dockerfile' }
          })
        }
      ]);
      const fly = new Fly(mockFlyConfig);
      await fly.deploy(deployOptions);

      expect(spawnCount('ips')).toBe(0);
      expect(spawnCount('deploy')).toBe(1);
    });

    it('should ensure addresses before the deploy', async () => {
      const fly = new Fly(mockFlyConfig);
      await fly.deploy(deployOptions);

      const order = mockSpawn.mock.calls.map((call) =>
        call[1].slice(0, 2).join(' ')
      );
      const list = order.indexOf('ips list');
      const v4 = order.indexOf('ips allocate-v4');
      const v6 = order.indexOf('ips allocate-v6');
      const deploy = order.findIndex((cmd) => cmd.startsWith('deploy'));

      expect(list).toBeGreaterThan(-1);
      expect(v4).toBeGreaterThan(list);
      expect(v6).toBeGreaterThan(list);
      expect(deploy).toBeGreaterThan(v4);
      expect(deploy).toBeGreaterThan(v6);
    });

    it('should not touch addresses for a build only deploy', async () => {
      setupFlyMocks([
        {
          cmdMatch: /deploy .* --build-only/,
          resolveOrReject: 'resolve',
          output: `registry.fly.io/${mockDefs.testApp}:deployment-1`
        }
      ]);
      const fly = new Fly(mockFlyConfig);
      await fly.deploy({ ...deployOptions, buildOnly: true });

      expect(spawnCount('ips')).toBe(0);
      expect(spawnCount('deploy')).toBe(1);
    });

    it('should fail the deploy without deploying when the addresses cannot be ensured', async () => {
      setupFlyMocks([
        {
          cmdMatch: /ips list/,
          resolveOrReject: 'reject',
          output: 'Error: app not found'
        }
      ]);
      const fly = new Fly(mockFlyConfig);

      await expect(fly.deploy(deployOptions)).rejects.toThrow(
        'something broke'
      );

      expect(spawnCount('deploy')).toBe(0);
    });
  });

  describe('secrets', () => {
    // Note! `secrets list` is already tested in the extensive test matrix
    it('should set secret and auto-deploy', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.secrets.set({ TEST_SECRET: 'value' });

      assertSpawn('exact', [
        'secrets',
        'set',
        '--app',
        mockDefs.testApp,
        'TEST_SECRET=value'
      ]);
    });

    it('should set secret and skip deployment', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.secrets.set({ TEST_SECRET: 'value' }, { stage: true });

      assertSpawn('exact', [
        'secrets',
        'set',
        '--app',
        mockDefs.testApp,
        '--stage',
        'TEST_SECRET=value'
      ]);
    });

    it('should set secret with spaces in value', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.secrets.set({ TEST_SECRET: 'value with space' });

      assertSpawn('exact', [
        'secrets',
        'set',
        '--app',
        mockDefs.testApp,
        'TEST_SECRET=value\\ with\\ space'
      ]);
    });

    it('should unset secret and auto-deploy', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.secrets.unset('TEST_SECRET');

      assertSpawn('exact', [
        'secrets',
        'unset',
        '--app',
        mockDefs.testApp,
        'TEST_SECRET'
      ]);
    });

    it('should unset secret and skip deployment', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      await fly.secrets.unset('TEST_SECRET', { stage: true });

      assertSpawn('exact', [
        'secrets',
        'unset',
        '--app',
        mockDefs.testApp,
        '--stage',
        'TEST_SECRET'
      ]);
    });

    it('should list secrets for instance app', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      const response = await fly.secrets.list();

      assertSpawn('exact', [
        'secrets',
        'list',
        '--app',
        mockDefs.testApp,
        '--json'
      ]);
      expect(response).toEqual(mockListSecretForAppResponse);
    });

    it('should list secrets for an app', async () => {
      const fly = new Fly(mockFlyConfig);
      const response = await fly.secrets.list({ app: mockDefs.testApp });

      assertSpawn('exact', [
        'secrets',
        'list',
        '--app',
        mockDefs.testApp,
        '--json'
      ]);
      expect(response).toEqual(mockListSecretForAppResponse);
    });

    it('should list secrets for all apps', async () => {
      const fly = new Fly(mockFlyConfig);
      const response = await fly.secrets.list('all');

      assertSpawn('exact', ['apps', 'list', '--json']);
      assertSpawn('exact', [
        'secrets',
        'list',
        '--app',
        mockListSecretForAllResponse[0].app,
        '--json'
      ]);
      assertSpawn('exact', [
        'secrets',
        'list',
        '--app',
        mockListSecretForAllResponse[1].app,
        '--json'
      ]);
      expect(response).toEqual(mockListSecretForAllResponse);
    });
  });

  describe('machines.restart', () => {
    const machineId = 'machine-id';

    /** Status rules reporting the given machine states, one per poll */
    const statusRules = (states: Array<string>) =>
      states.map((state) => ({
        cmdMatch: /^status --app test-app --json$/,
        resolveOrReject: 'resolve' as const,
        output: JSON.stringify({
          ...mockStatusResponse(mockDefs.testApp),
          machines: mockStatusResponse(mockDefs.testApp).machines.map((m) => ({
            ...m,
            state
          }))
        }),
        calls: 1
      }));

    /** Index of the first spawn call whose args contain all given words */
    const callIndex = (...words: Array<string>) =>
      mockSpawn.mock.calls.findIndex((call) =>
        words.every((word) => call[1].includes(word))
      );

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      {
        name: 'waits for stopped before starting',
        states: ['stopping', 'stopped', 'started']
      },
      {
        name: 'counts suspended as stopped',
        states: ['suspended', 'started']
      }
    ])('$name', async ({ states }) => {
      setupFlyMocks([
        {
          cmdMatch: /machine (stop|start) /,
          resolveOrReject: 'resolve',
          output: ''
        },
        ...statusRules(states)
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });

      const done = fly.machines.restart(mockDefs.testApp, machineId);
      await vi.advanceTimersByTimeAsync(30_000);
      await expect(done).resolves.toBeUndefined();

      const stopAt = callIndex('machine', 'stop');
      const startAt = callIndex('machine', 'start');
      expect(stopAt).toBeGreaterThanOrEqual(0);
      // Every status poll reporting a stopped state precedes the start
      const stoppedPolls = states.findIndex((s) =>
        ['stopped', 'suspended'].includes(s)
      );
      const statusCalls = mockSpawn.mock.calls
        .map((call, index) => ({ call, index }))
        .filter(({ call }) => call[1].includes('status'));
      expect(statusCalls.length).toBe(states.length);
      expect(startAt).toBeGreaterThan(statusCalls[stoppedPolls].index);
      expect(startAt).toBeLessThan(statusCalls[stoppedPolls + 1].index);
    });

    it('rejects without starting when the machine never stops', async () => {
      setupFlyMocks([
        {
          cmdMatch: /machine stop /,
          resolveOrReject: 'resolve',
          output: ''
        },
        {
          cmdMatch: /^status --app test-app --json$/,
          resolveOrReject: 'resolve',
          output: JSON.stringify({
            ...mockStatusResponse(mockDefs.testApp),
            machines: mockStatusResponse(mockDefs.testApp).machines.map(
              (m) => ({ ...m, state: 'stopping' })
            )
          })
        }
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });

      const done = fly.machines.restart(mockDefs.testApp, machineId);
      const assertion = expect(done).rejects.toThrow(
        `Machine '${machineId}' in app '${mockDefs.testApp}' did not reach stopped/suspended in time`
      );
      await vi.advanceTimersByTimeAsync(130_000);
      await assertion;
      await expect(done).rejects.toThrow('was stopped but did not start again');

      expect(callIndex('machine', 'start')).toBe(-1);
    });

    it('keeps polling when a status call fails', async () => {
      setupFlyMocks([
        {
          cmdMatch: /machine (stop|start) /,
          resolveOrReject: 'resolve',
          output: ''
        },
        {
          cmdMatch: /^status --app test-app --json$/,
          resolveOrReject: 'reject',
          output: 'status unavailable',
          calls: 1
        },
        ...statusRules(['stopped', 'started'])
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });

      const done = fly.machines.restart(mockDefs.testApp, machineId);
      await vi.advanceTimersByTimeAsync(30_000);
      await expect(done).resolves.toBeUndefined();
    });

    it('says the machine was stopped when the start fails', async () => {
      setupFlyMocks([
        {
          cmdMatch: /machine stop /,
          resolveOrReject: 'resolve',
          output: ''
        },
        {
          cmdMatch: /machine start /,
          resolveOrReject: 'reject',
          output: 'start refused'
        },
        ...statusRules(['stopped'])
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });

      const done = fly.machines.restart(mockDefs.testApp, machineId);
      const assertion = expect(done).rejects.toThrow(
        'was stopped but did not start again'
      );
      await vi.advanceTimersByTimeAsync(30_000);
      await assertion;
    });
  });

  describe('status', () => {
    it('should return status object', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      const status = await fly.status();

      expect(status).toEqual(mockStatusResponse(mockDefs.testApp));
    });

    it('should return null when a machine lacks imageRef, config and events', async () => {
      setupFlyMocks([
        {
          cmdMatch: /status --app test-app --json/,
          resolveOrReject: 'resolve',
          output: JSON.stringify(mockPartialStatusResponse(mockDefs.testApp))
        }
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });

      expect(await fly.status()).toBeNull();
    });

    it('should return status null when app does not exist', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.unknownApp });
      const status = await fly.status();

      expect(status).toBeNull();
    });
  });

  describe('statusExtended', () => {
    it('should return status object with domains and secrets', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      const status = await fly.statusExtended();

      expect(status).toEqual({
        ...mockStatusResponse(mockDefs.testApp),
        domains: expect.any(Array),
        secrets: expect.any(Array)
      });
    });

    it('should return null when app does not exist', async () => {
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.unknownApp });
      const status = await fly.statusExtended();

      expect(status).toBeNull();
    });

    it('should return status with no domains when certs list does not parse', async () => {
      setupFlyMocks([
        {
          cmdMatch: /certs list --app test-app/,
          resolveOrReject: 'resolve',
          output: JSON.stringify([{ hostname: 'test.io' }])
        }
      ]);
      const fly = new Fly({ ...mockFlyConfig, app: mockDefs.testApp });
      const status = await fly.statusExtended();

      expect(status).toEqual({
        ...mockStatusResponse(mockDefs.testApp),
        domains: [],
        secrets: expect.any(Array)
      });
    });
  });
});
