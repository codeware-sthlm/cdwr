import { InfisicalSDK } from '@infisical/sdk';
import {
  type Mock,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { fakeInfisical } from './fake-infisical';
import { withInfisical } from './with-infisical';

vi.mock('@infisical/sdk');

describe('withInfisical', () => {
  const mockSecrets = [
    {
      secretKey: 'API_KEY',
      secretValue: 'test-key',
      secretMetadata: [],
      version: 1
    },
    {
      secretKey: 'DATABASE_URL',
      secretValue: 'postgres://test',
      secretMetadata: [],
      version: 1
    }
  ];

  let login: Mock;
  let accessToken: Mock;
  let listSecretsWithImports: Mock;
  let listFolders: Mock;
  let mockClient: InfisicalSDK;
  let originalEnv: NodeJS.ProcessEnv;

  console.log = vi.fn();

  beforeEach(() => {
    originalEnv = { ...process.env };
    login = vi.fn().mockResolvedValue({});
    accessToken = vi.fn();
    listSecretsWithImports = vi.fn().mockResolvedValue(mockSecrets);
    // Default empty folders with relativePath
    listFolders = vi.fn().mockResolvedValue([]);
    mockClient = fakeInfisical({
      auth: { accessToken, universalAuth: { login } },
      secrets: { listSecretsWithImports },
      folders: { listFolders }
    });

    vi.mocked(InfisicalSDK).mockImplementation(function () {
      return mockClient;
    });

    // Set required environment variables
    process.env['INFISICAL_CLIENT_ID'] = 'test-client-id';
    process.env['INFISICAL_CLIENT_SECRET'] = 'test-client-secret';
    process.env['INFISICAL_PROJECT_ID'] = 'test-project-id';
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.clearAllMocks();
  });

  describe('Authentication', () => {
    it('should authenticate with universal auth when CLIENT_ID and CLIENT_SECRET are provided', async () => {
      await withInfisical();

      expect(login).toHaveBeenCalledWith({
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret'
      });
    });

    it('should authenticate with service token when INFISICAL_SERVICE_TOKEN is provided', async () => {
      delete process.env['INFISICAL_CLIENT_ID'];
      delete process.env['INFISICAL_CLIENT_SECRET'];
      process.env['INFISICAL_SERVICE_TOKEN'] = 'test-service-token';

      await withInfisical();

      expect(accessToken).toHaveBeenCalledWith('test-service-token');
    });

    it('should use EU site when site option is "eu"', async () => {
      await withInfisical({ site: 'eu' });

      expect(InfisicalSDK).toHaveBeenCalledWith({
        siteUrl: 'https://eu.infisical.com'
      });
    });

    it('should use US site by default', async () => {
      await withInfisical();

      expect(InfisicalSDK).toHaveBeenCalledWith({
        siteUrl: undefined
      });
    });

    it('should use credentials from options when env vars are not set', async () => {
      delete process.env['INFISICAL_CLIENT_ID'];
      delete process.env['INFISICAL_CLIENT_SECRET'];
      delete process.env['INFISICAL_PROJECT_ID'];

      await withInfisical({
        clientId: 'option-client-id',
        clientSecret: 'option-client-secret',
        projectId: 'option-project-id'
      });

      expect(login).toHaveBeenCalledWith({
        clientId: 'option-client-id',
        clientSecret: 'option-client-secret'
      });
    });

    it('should prioritize options over env vars when both are provided', async () => {
      // The beforeEach already sets test-client-id, test-client-secret, test-project-id
      // This test verifies explicit options take precedence over env vars

      await withInfisical({
        clientId: 'option-client-id',
        clientSecret: 'option-client-secret',
        projectId: 'option-project-id'
      });

      // Should use options, not env vars from beforeEach
      expect(login).toHaveBeenCalledWith({
        clientId: 'option-client-id',
        clientSecret: 'option-client-secret'
      });
    });

    it('should merge options with env vars when some are missing', async () => {
      process.env['INFISICAL_CLIENT_ID'] = 'env-client-id';
      delete process.env['INFISICAL_CLIENT_SECRET'];
      delete process.env['INFISICAL_PROJECT_ID'];

      await withInfisical({
        clientSecret: 'option-client-secret',
        projectId: 'option-project-id'
      });

      expect(login).toHaveBeenCalledWith({
        clientId: 'env-client-id',
        clientSecret: 'option-client-secret'
      });
    });

    it('should use projectId from options when fetching secrets', async () => {
      delete process.env['INFISICAL_PROJECT_ID'];

      await withInfisical({
        clientId: 'option-client-id',
        clientSecret: 'option-client-secret',
        projectId: 'option-project-id'
      });

      expect(listSecretsWithImports).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'option-project-id'
        })
      );
    });
  });

  describe('Error Handling', () => {
    it('should throw error when credentials are missing', async () => {
      delete process.env['INFISICAL_CLIENT_ID'];
      delete process.env['INFISICAL_CLIENT_SECRET'];
      delete process.env['INFISICAL_PROJECT_ID'];
      delete process.env['INFISICAL_SERVICE_TOKEN'];

      await expect(withInfisical()).rejects.toThrow(
        'Could not resolve Infisical credentials'
      );
    });

    it('should return null when credentials are missing and silent mode is enabled', async () => {
      delete process.env['INFISICAL_CLIENT_ID'];
      delete process.env['INFISICAL_CLIENT_SECRET'];
      delete process.env['INFISICAL_PROJECT_ID'];

      const result = await withInfisical({ silent: true });

      expect(result).toBeNull();
    });

    it('should throw error when API call fails', async () => {
      listSecretsWithImports.mockRejectedValue(new Error('API Error'));

      await expect(withInfisical()).rejects.toThrow('API Error');
    });

    it('should return null when API call fails and silent mode is enabled', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {
          // Mock implementation
        });
      listSecretsWithImports.mockRejectedValue(new Error('API Error'));

      const result = await withInfisical({ silent: true });

      expect(result).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalledWith('API Error');
      consoleErrorSpy.mockRestore();
    });
  });

  describe('Secrets Fetching', () => {
    it('should fetch secrets with default options', async () => {
      const result = await withInfisical();

      expect(listSecretsWithImports).toHaveBeenCalledWith({
        environment: 'development',
        projectId: 'test-project-id',
        attachToProcessEnv: false,
        expandSecretReferences: true,
        recursive: false,
        secretPath: undefined,
        tagSlugs: undefined
      });
      expect(result).toEqual(mockSecrets);
    });

    it('should use custom environment', async () => {
      await withInfisical({ environment: 'production' });

      expect(listSecretsWithImports).toHaveBeenCalledWith(
        expect.objectContaining({
          environment: 'production'
        })
      );
    });

    it('should apply filter options', async () => {
      await withInfisical({
        filter: {
          path: '/app/config',
          recurse: true,
          tags: ['backend', 'api']
        }
      });

      expect(listSecretsWithImports).toHaveBeenCalledWith(
        expect.objectContaining({
          secretPath: '/app/config',
          recursive: true,
          tagSlugs: ['backend', 'api']
        })
      );
    });

    it('should inject secrets into process.env when injectEnv is true', async () => {
      await withInfisical({ injectEnv: true });

      expect(listSecretsWithImports).toHaveBeenCalledWith(
        expect.objectContaining({
          attachToProcessEnv: true
        })
      );
    });
  });

  describe('Folder Grouping', () => {
    beforeEach(() => {
      // Create fresh folder mocks with relativePath
      const mockFolders = [
        { name: 'app', recursivePath: 'app', relativePath: '/app' },
        {
          name: 'config',
          recursivePath: 'app/config',
          relativePath: '/app/config'
        }
      ];

      // Update the folders mock
      listFolders.mockResolvedValue(mockFolders);

      const mockAppSecrets = [
        {
          secretKey: 'APP_NAME',
          secretValue: 'MyApp',
          secretMetadata: [],
          version: 1
        }
      ];
      const mockConfigSecrets = [
        {
          secretKey: 'PORT',
          secretValue: '3000',
          secretMetadata: [],
          version: 1
        }
      ];

      listSecretsWithImports
        .mockResolvedValueOnce(mockAppSecrets)
        .mockResolvedValueOnce(mockConfigSecrets);
    });

    it('should group secrets by folder when groupByFolder is true', async () => {
      const result = await withInfisical({ groupByFolder: true });

      expect(listFolders).toHaveBeenCalledWith({
        environment: 'development',
        projectId: 'test-project-id',
        path: undefined,
        recursive: true
      });

      expect(result).toEqual([
        {
          path: expect.stringContaining('app'),
          secrets: expect.any(Array)
        },
        {
          path: expect.stringContaining('config'),
          secrets: expect.any(Array)
        }
      ]);
    });

    it('should handle folder recursivePath correctly', async () => {
      await withInfisical({ groupByFolder: true });

      // Should call listSecretsWithImports for each folder
      expect(listSecretsWithImports).toHaveBeenCalledTimes(2);
    });

    it('should apply path filter when grouping by folder', async () => {
      await withInfisical({
        groupByFolder: true,
        filter: { path: '/tenant1' }
      });

      expect(listFolders).toHaveBeenCalledWith(
        expect.objectContaining({
          path: '/tenant1'
        })
      );
    });
  });

  describe('Hooks', () => {
    it('should call onConnect hook with client instance', async () => {
      const onConnect = vi.fn();

      await withInfisical({ onConnect });

      expect(onConnect).toHaveBeenCalledWith(mockClient);
    });
  });

  describe('Type Safety', () => {
    it('should return correct type for flat secrets', async () => {
      const result = await withInfisical();
      expect(Array.isArray(result)).toBe(true);
      expect(result[0]).toHaveProperty('secretKey');
    });

    it('should return correct type for grouped secrets', async () => {
      listFolders.mockResolvedValue([
        { name: 'test', recursivePath: 'test', relativePath: '/test' }
      ]);
      listSecretsWithImports.mockResolvedValue([]);

      const result = await withInfisical({ groupByFolder: true });
      expect(Array.isArray(result)).toBe(true);
      if (result.length > 0) {
        expect(result[0]).toHaveProperty('path');
        expect(result[0]).toHaveProperty('secrets');
      }
    });
  });
});
