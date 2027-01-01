import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { extractPayloadConfig } from './extract-payload-config';

describe('extractPayloadConfig', () => {
  console.log = vi.fn();
  console.warn = vi.fn();

  const properties = `
  const Users: CollectionConfig = {
    fields: [],
    slug: 'users'
  };
  const buildPath = 'dist/apps/app/build';
  const connectionString = 'db-connection-string';
  `;

  const configObject = `
  {
    admin: {
      bundler: webpackBundler(),
      user: Users.slug,
      buildPath
    },
    collections: [Users],
    db: postgresAdapter({
      pool: { connectionString }
    }),
    editor: slateEditor({}),
    graphQL: {
      disable: false,
      schemaOutputFile: resolve(__dirname, 'generated/schema.graphql')
    }
  }
  `;

  const expectedConfig = {
    admin: {
      bundler: 'webpackBundler()',
      user: 'users',
      buildPath: 'dist/apps/app/build'
    },
    collections: [{ fields: [], slug: 'users' }],
    db: expect.stringContaining('postgresAdapter'),
    editor: expect.stringContaining('slateEditor'),
    graphQL: {
      disable: false,
      schemaOutputFile: expect.stringContaining(
        `resolve(__dirname, 'generated/schema.graphql')`
      )
    }
  };

  let root: string;

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'extract-payload-config-'));

    // Create a file with inline config object
    mkdirSync(join(root, 'default-config'));
    writeFileSync(
      join(root, 'default-config', 'payload.config.ts'),
      `
${properties}
export default buildConfig(${configObject});
`
    );

    // Create a file with named config object
    mkdirSync(join(root, 'named-config'));
    writeFileSync(
      join(root, 'named-config', 'payload.config.ts'),
      `
${properties}
const config = ${configObject};
export default buildConfig(config);
`
    );

    // Create a file with unused named config object and no default export
    mkdirSync(join(root, 'named-config-no-default'));
    writeFileSync(
      join(root, 'named-config-no-default', 'payload.config.ts'),
      `
${properties}
const config = ${configObject};
`
    );

    // Create a file with unused named config object and default export
    mkdirSync(join(root, 'named-config-and-default'));
    writeFileSync(
      join(root, 'named-config-and-default', 'payload.config.ts'),
      `
${properties}
const config = {
  admin: {
    bundler: webpackBundler(),
    user: Users.slug,
  }
};
export default buildConfig(${configObject});
`
    );

    // Create a file with no config object
    mkdirSync(join(root, 'no-config'));
    writeFileSync(join(root, 'no-config', 'payload.config.ts'), 'foo bar');
  });

  describe('full config', () => {
    it('should extract inline config object', () => {
      const result = extractPayloadConfig(join(root, 'default-config'));
      console.log('perf', result.formattedMetrics);

      expect(result.config).toMatchObject(expectedConfig);
    });

    it('should extract named config object', () => {
      const result = extractPayloadConfig(join(root, 'named-config'));
      console.log('perf', result.formattedMetrics);

      expect(result.config).toEqual(expectedConfig);
    });

    it('should extract named config object when a named config object also exists', () => {
      const result = extractPayloadConfig(
        join(root, 'named-config-and-default')
      );
      console.log('perf', result.formattedMetrics);

      expect(result.config).toEqual(expectedConfig);
    });

    it('should handle not finding any config object in the file', () => {
      const result = extractPayloadConfig(join(root, 'no-config'));
      console.log('perf', result.formattedMetrics);

      expect(result.config).toBeUndefined();
      expect(result.error).toEqual(
        'Could not find a valid Payload config object'
      );
    });

    it('should handle not finding any config object in the file when a named config object also exists', () => {
      const result = extractPayloadConfig(
        join(root, 'named-config-no-default')
      );
      console.log('perf', result.formattedMetrics);

      expect(result.config).toBeUndefined();
      expect(result.error).toEqual(
        'Could not find a valid Payload config object'
      );
    });

    it('should handle non-existent config file', () => {
      const result = extractPayloadConfig(join(root, 'unknown-path'));
      console.log('perf', result.formattedMetrics);

      expect(result.config).toBeUndefined();
      expect(result.error).toEqual(
        `Config file '${join(root, 'unknown-path', 'payload.config.ts')}' does not exist`
      );
    });
  });

  describe('partial config', () => {
    it('should lookup admin object', () => {
      const result = extractPayloadConfig(
        join(root, 'default-config'),
        'admin'
      );
      console.log('perf', result.formattedMetrics);
      expect(result.config).toEqual({ admin: expectedConfig.admin });
    });

    it('should lookup graphQL disabled state', () => {
      const result = extractPayloadConfig(
        join(root, 'default-config'),
        'graphQL.disable'
      );
      console.log('perf', result);
      expect(result.config).toEqual({ graphQL: { disable: false } });
    });

    it('should get empty object for unused top property', () => {
      const result = extractPayloadConfig(
        join(root, 'default-config'),
        'email'
      );
      console.log('perf', result);
      expect(result.config).toEqual({});
    });

    it('should get empty object for unused deep property', () => {
      const result = extractPayloadConfig(
        join(root, 'default-config'),
        'email.fromAddress'
      );
      console.log('perf', result);
      expect(result.config).toEqual({});
    });

    it('should get nested empty object for unused deep property for used parent', () => {
      const result = extractPayloadConfig(
        join(root, 'default-config'),
        'admin.autoLogin'
      );
      console.log('perf', result);
      expect(result.config).toEqual({ admin: {} });
    });
  });
});
