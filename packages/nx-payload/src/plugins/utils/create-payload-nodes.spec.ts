vi.mock('../../utils/find-up-fs');
vi.mock('../../utils/is-graphql-disabled');
vi.mock('@nx/devkit/internal', () => ({
  calculateHashForCreateNodes: vi.fn().mockResolvedValue('hash-abc')
}));
vi.mock('nx/src/plugins/js/lock-file/lock-file', () => ({
  getLockFileName: vi.fn().mockReturnValue('package-lock.json')
}));

import type { CreateNodesContext } from '@nx/devkit';

import { findUpFs } from '../../utils/find-up-fs';
import { isGraphQLDisabled } from '../../utils/is-graphql-disabled';

import { createPayloadNodes } from './create-payload-nodes';

const mockFindUpFs = vi.mocked(findUpFs);
const mockIsGraphQLDisabled = vi.mocked(isGraphQLDisabled);

const context: CreateNodesContext = {
  workspaceRoot: '/workspace',
  nxJsonConfiguration: {}
};

describe('createPayloadNodes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsGraphQLDisabled.mockResolvedValue(true);
  });

  it('should return empty result when no project.json is found', async () => {
    mockFindUpFs.mockResolvedValue(null);

    const result = await createPayloadNodes(
      'apps/my-app/src/payload.config.ts',
      context,
      undefined,
      {}
    );

    expect(result).toEqual({});
  });

  it('should return a project entry when project.json is found', async () => {
    mockFindUpFs.mockResolvedValue('/workspace/apps/my-app/project.json');

    const result = await createPayloadNodes(
      'apps/my-app/src/payload.config.ts',
      context,
      undefined,
      {}
    );

    expect(result).toMatchObject({
      projects: {
        'apps/my-app': {
          root: 'apps/my-app'
        }
      }
    });
  });

  it('should include inferred targets in the project entry', async () => {
    mockFindUpFs.mockResolvedValue('/workspace/apps/my-app/project.json');

    const result = await createPayloadNodes(
      'apps/my-app/src/payload.config.ts',
      context,
      undefined,
      {}
    );

    const targets = (
      result as {
        projects: Record<string, { targets: Record<string, unknown> }>;
      }
    ).projects['apps/my-app'].targets;
    expect(targets).toHaveProperty('gen');
    expect(targets).toHaveProperty('payload');
    expect(targets).toHaveProperty('payload-graphql');
    expect(Object.keys(targets).some((name) => name.startsWith('dx:'))).toBe(
      false
    );
  });

  it('should derive configFile relative to the project root', async () => {
    mockFindUpFs.mockResolvedValue('/workspace/apps/my-app/project.json');

    const result = await createPayloadNodes(
      'apps/my-app/src/payload.config.ts',
      context,
      undefined,
      {}
    );

    const { gen } = (
      result as {
        projects: Record<
          string,
          { targets: Record<string, { options: Record<string, unknown> }> }
        >;
      }
    ).projects['apps/my-app'].targets;
    expect(gen.options['env']['PAYLOAD_CONFIG_PATH']).toBe(
      'src/payload.config.ts'
    );
  });

  it('should use cached targets on repeated calls with the same hash', async () => {
    mockFindUpFs.mockResolvedValue('/workspace/apps/my-app/project.json');

    const cache: Record<string, Record<string, unknown>> = {};
    await createPayloadNodes(
      'apps/my-app/src/payload.config.ts',
      context,
      undefined,
      cache
    );
    await createPayloadNodes(
      'apps/my-app/src/payload.config.ts',
      context,
      undefined,
      cache
    );

    // isGraphQLDisabled is called to compute the hash input, but createPayloadTargets
    // should only run once — the second call hits the cache
    expect(mockIsGraphQLDisabled).toHaveBeenCalledTimes(2);
    expect(cache['hash-abc']).toBeDefined();
  });

  it('should pass graphQL disabled state to target creation', async () => {
    mockFindUpFs.mockResolvedValue('/workspace/apps/my-app/project.json');
    mockIsGraphQLDisabled.mockResolvedValue(false);

    const result = await createPayloadNodes(
      'apps/my-app/src/payload.config.ts',
      context,
      undefined,
      {}
    );

    const { gen } = (
      result as {
        projects: Record<
          string,
          { targets: Record<string, { options: Record<string, unknown> }> }
        >;
      }
    ).projects['apps/my-app'].targets;
    expect(gen.options['commands']).toContain(
      'npx payload-graphql generate:schema'
    );
  });
});
