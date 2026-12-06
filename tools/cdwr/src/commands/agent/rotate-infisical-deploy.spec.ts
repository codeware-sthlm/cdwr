import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sharedSecretBases } from './rotate-infisical-deploy';

describe('sharedSecretBases', () => {
  let root: string;

  const app = (name: string, config: unknown, flyName?: string) => {
    const dir = join(root, 'apps', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'github.json'), JSON.stringify(config));
    if (flyName) writeFileSync(join(dir, 'fly.toml'), `app = '${flyName}'\n`);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cdwr-shared-secrets-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('skips a stray file beside the app folders', () => {
    app('cms', {}, 'cdwr-cms');
    writeFileSync(join(root, 'apps', '.DS_Store'), '');

    expect(sharedSecretBases(root)).toEqual([
      { app: 'cms', flyName: 'cdwr-cms' }
    ]);
  });

  it('reads an app folder that is a symlink', () => {
    const real = mkdtempSync(join(tmpdir(), 'cdwr-shared-secrets-app-'));
    try {
      writeFileSync(join(real, 'github.json'), '{}');
      writeFileSync(join(real, 'fly.toml'), "app = 'cdwr-cms'\n");
      mkdirSync(join(root, 'apps'));
      symlinkSync(real, join(root, 'apps', 'cms'));

      expect(sharedSecretBases(root)).toEqual([
        { app: 'cms', flyName: 'cdwr-cms' }
      ]);
    } finally {
      rmSync(real, { recursive: true, force: true });
    }
  });

  it('skips a symlink to a file', () => {
    app('cms', {}, 'cdwr-cms');
    writeFileSync(join(root, 'notes.txt'), '');
    symlinkSync(join(root, 'notes.txt'), join(root, 'apps', 'notes'));

    expect(sharedSecretBases(root)).toEqual([
      { app: 'cms', flyName: 'cdwr-cms' }
    ]);
  });

  it('leaves out a folder without github.json or fly.toml', () => {
    app('cms', {}, 'cdwr-cms');
    app('builder', {});
    mkdirSync(join(root, 'apps', 'docs'));

    expect(sharedSecretBases(root)).toEqual([
      { app: 'cms', flyName: 'cdwr-cms' }
    ]);
  });

  it('stops on a github.json that cannot be read', () => {
    mkdirSync(join(root, 'apps', 'cms', 'github.json'), { recursive: true });

    expect(() => sharedSecretBases(root)).toThrow(/github\.json can't be read/);
  });
});
