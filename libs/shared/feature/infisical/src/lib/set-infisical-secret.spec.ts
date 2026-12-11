import { InfisicalSDK } from '@infisical/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setInfisicalSecret } from './set-infisical-secret';

vi.mock('@infisical/sdk');

describe('setInfisicalSecret', () => {
  const createSecret = vi.fn();
  const updateSecret = vi.fn();
  const listSecrets = vi.fn();
  const listSecretsWithImports = vi.fn();
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env['INFISICAL_CLIENT_ID'] = 'id';
    process.env['INFISICAL_CLIENT_SECRET'] = 'secret';
    process.env['INFISICAL_PROJECT_ID'] = 'project-1';
    delete process.env['INFISICAL_SERVICE_TOKEN'];
    delete process.env['INFISICAL_SITE'];

    vi.mocked(InfisicalSDK).mockImplementation(function () {
      return {
        auth: () => ({
          universalAuth: { login: vi.fn().mockResolvedValue({}) },
          getAccessToken: () => 'token-1'
        }),
        secrets: () => ({
          createSecret,
          updateSecret,
          listSecrets,
          listSecretsWithImports
        })
      } as unknown as InfisicalSDK;
    });
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.clearAllMocks();
  });

  it('creates only, never updating, with createOnly', async () => {
    createSecret.mockResolvedValue({});
    await expect(
      setInfisicalSecret({
        environment: 'production',
        path: '/apps/cms',
        key: 'K',
        value: 'v',
        createOnly: true
      })
    ).resolves.toEqual({ action: 'created', key: 'K', path: '/apps/cms' });
    expect(createSecret).toHaveBeenCalledTimes(1);
    expect(updateSecret).not.toHaveBeenCalled();
  });

  it('lets an already-exists error through with createOnly', async () => {
    createSecret.mockRejectedValue(new Error('Secret K already exists'));
    await expect(
      setInfisicalSecret({
        environment: 'production',
        key: 'K',
        value: 'v',
        createOnly: true
      })
    ).rejects.toThrow('already exists');
    expect(updateSecret).not.toHaveBeenCalled();
  });

  it('updates first by default', async () => {
    updateSecret.mockResolvedValue({});
    await expect(
      setInfisicalSecret({ environment: 'production', key: 'K', value: 'v' })
    ).resolves.toMatchObject({ action: 'updated' });
    expect(createSecret).not.toHaveBeenCalled();
  });

  it('creates a missing key that the folder only imports with the same value', async () => {
    updateSecret.mockRejectedValue(new Error('[StatusCode=404] not found'));
    listSecretsWithImports.mockResolvedValue([
      {
        secretKey: 'DEPLOY_ENABLED',
        secretValue: 'true',
        secretPath: '/apps/cms'
      }
    ]);
    createSecret.mockResolvedValue({});

    await expect(
      setInfisicalSecret({
        environment: 'production',
        path: '/tenants/demo/apps/cms',
        key: 'DEPLOY_ENABLED',
        value: 'true'
      })
    ).resolves.toEqual({
      action: 'created',
      key: 'DEPLOY_ENABLED',
      path: '/tenants/demo/apps/cms'
    });
    expect(listSecretsWithImports).not.toHaveBeenCalled();
    expect(createSecret).toHaveBeenCalledTimes(1);
  });

  it('counts a rejected update as written when the folder stores the value', async () => {
    updateSecret.mockRejectedValue(new Error('[StatusCode=403] forbidden'));
    listSecrets.mockResolvedValue({
      secrets: [{ secretKey: 'K', secretValue: 'v' }]
    });

    await expect(
      setInfisicalSecret({
        environment: 'production',
        path: '/apps/cms',
        key: 'K',
        value: 'v'
      })
    ).resolves.toMatchObject({ action: 'updated' });
    expect(listSecrets).toHaveBeenCalledWith(
      expect.objectContaining({
        secretPath: '/apps/cms',
        recursive: false,
        includeImports: false,
        expandSecretReferences: false
      })
    );
    expect(createSecret).not.toHaveBeenCalled();
  });

  it('throws a rejected update when only an import stores the value', async () => {
    updateSecret.mockRejectedValue(new Error('[StatusCode=403] forbidden'));
    listSecrets.mockResolvedValue({ secrets: [] });
    listSecretsWithImports.mockResolvedValue([
      { secretKey: 'K', secretValue: 'v', secretPath: '/apps/cms' }
    ]);

    await expect(
      setInfisicalSecret({ environment: 'production', key: 'K', value: 'v' })
    ).rejects.toThrow('403');
    expect(createSecret).not.toHaveBeenCalled();
  });

  it('throws a rejected update when the folder stores another value', async () => {
    updateSecret.mockRejectedValue(new Error('[StatusCode=403] forbidden'));
    listSecrets.mockResolvedValue({
      secrets: [{ secretKey: 'K', secretValue: 'old' }]
    });

    await expect(
      setInfisicalSecret({ environment: 'production', key: 'K', value: 'v' })
    ).rejects.toThrow('403');
    expect(createSecret).not.toHaveBeenCalled();
  });
});
