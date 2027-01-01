import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { createClient } from '@codeware/shared/feature/infisical';
import { vi } from 'vitest';

import { hasProvisioningTraces, hasStatsIds } from './provisioning-traces';

vi.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: vi.fn()
}));

// The real status reader, without the SDK client behind the barrel
vi.mock('@codeware/shared/feature/infisical', async () => ({
  ...(await vi.importActual<
    typeof import('../../../../libs/shared/feature/infisical/src/lib/error-status')
  >('../../../../libs/shared/feature/infisical/src/lib/error-status')),
  createClient: vi.fn()
}));

// The pure barrel also exports sanitize-html, whose parser ships ESM that the specs
// cannot load, so it is narrowed to the real modules the reader uses
vi.mock('@codeware/shared/util/pure', async () => ({
  ...(await vi.importActual<
    typeof import('../../../../libs/shared/util/pure/src/lib/deploy-enabled')
  >('../../../../libs/shared/util/pure/src/lib/deploy-enabled')),
  ...(await vi.importActual<
    typeof import('../../../../libs/shared/util/pure/src/lib/get-app-name')
  >('../../../../libs/shared/util/pure/src/lib/get-app-name'))
}));

const listFolders = vi.fn();
const create = vi.mocked(createClient);

const deployEnv = (value: string) =>
  vi
    .mocked(getEnv)
    .mockReturnValue({ DEPLOY_ENV: value } as ReturnType<typeof getEnv>);

/** An SDK failure as the error helpers read it */
const failure = (status: number) =>
  new Error(`request failed [StatusCode=${status}]`);

describe('hasStatsIds', () => {
  it.each([
    ['a team', { statsTeamId: 'team' }, true],
    ['a website', { statsWebsiteId: 'site' }, true],
    ['a share link', { statsShareId: 'share' }, true],
    ['neither', {}, false],
    ['empty ids', { statsTeamId: '', statsWebsiteId: null }, false]
  ])('%s', (_name, ids, expected) => {
    expect(hasStatsIds(ids)).toBe(expected);
  });
});

describe('hasProvisioningTraces', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deployEnv('production');
    create.mockResolvedValue({
      client: { folders: () => ({ listFolders }) },
      projectId: 'project'
    } as unknown as Awaited<ReturnType<typeof createClient>>);
    listFolders.mockResolvedValue([]);
  });

  it('is true on stats ids without reading Infisical', async () => {
    expect(
      await hasProvisioningTraces({ deployment: 'acme', statsTeamId: 'team' })
    ).toBe(true);
    expect(create).not.toHaveBeenCalled();
  });

  it('is false without a deployment', async () => {
    expect(await hasProvisioningTraces({ deployment: null })).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it('is false outside production and preview', async () => {
    deployEnv('development');

    expect(await hasProvisioningTraces({ deployment: 'acme' })).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it.each(['production', 'preview'])(
    'is true when the folder exists in %s',
    async (environment) => {
      deployEnv(environment);
      listFolders.mockResolvedValue([{ name: 'moon' }, { name: 'acme' }]);

      expect(await hasProvisioningTraces({ deployment: 'acme' })).toBe(true);
      expect(listFolders).toHaveBeenCalledWith(
        expect.objectContaining({
          environment,
          projectId: 'project',
          path: '/tenants'
        })
      );
    }
  );

  it('is false when the listing is empty', async () => {
    expect(await hasProvisioningTraces({ deployment: 'acme' })).toBe(false);
  });

  it('is false when the listing names other folders only', async () => {
    listFolders.mockResolvedValue([{ name: 'moon' }, { name: 'acme-old' }]);

    expect(await hasProvisioningTraces({ deployment: 'acme' })).toBe(false);
  });

  it('is false when /tenants is not found', async () => {
    listFolders.mockRejectedValue(failure(404));

    expect(await hasProvisioningTraces({ deployment: 'acme' })).toBe(false);
  });

  it('throws when Infisical refuses the read', async () => {
    listFolders.mockRejectedValue(failure(403));

    await expect(hasProvisioningTraces({ deployment: 'acme' })).rejects.toThrow(
      '403'
    );
  });

  it('throws when the client cannot be created', async () => {
    create.mockRejectedValue(new Error('no credentials'));

    await expect(hasProvisioningTraces({ deployment: 'acme' })).rejects.toThrow(
      'no credentials'
    );
  });
});
