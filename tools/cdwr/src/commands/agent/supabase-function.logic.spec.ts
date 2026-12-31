import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  FUNCTION_NAME,
  deployArgs,
  errorLine,
  functionDir
} from './supabase-function.logic';

describe('deployArgs', () => {
  it('is exactly the API deploy of one function', () => {
    expect(deployArgs('apply-task', 'abcdefghijklmnopqrst')).toEqual([
      'functions',
      'deploy',
      'apply-task',
      '--use-api',
      '--no-verify-jwt',
      '--remote=abcdefghijklmnopqrst',
      '--workdir',
      'tools/cdwr/agent-queue',
      '--yes'
    ]);
  });
});

describe('FUNCTION_NAME', () => {
  it.each(['a', 'ingest-2', '9x'])('accepts %s', (name) => {
    expect(FUNCTION_NAME.test(name)).toBe(true);
  });

  it.each(['_shared', '-x', 'A', 'a/b', '..', 'a_b', ''])(
    'refuses %s',
    (name) => {
      expect(FUNCTION_NAME.test(name)).toBe(false);
    }
  );
});

describe('functionDir', () => {
  const FUNCTIONS = 'tools/cdwr/agent-queue/supabase/functions';
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cdwr-fn-logic-'));
    mkdirSync(join(root, FUNCTIONS, 'one'), { recursive: true });
    mkdirSync(join(root, FUNCTIONS, '_shared'), { recursive: true });
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('returns the folder of a function', () => {
    expect(functionDir(root, 'one')).toBe(join(root, FUNCTIONS, 'one'));
  });

  it('refuses a missing folder', () => {
    expect(() => functionDir(root, 'two')).toThrow(
      'two is not a function folder'
    );
  });

  it('refuses a file', () => {
    writeFileSync(join(root, FUNCTIONS, 'file'), 'x');
    expect(() => functionDir(root, 'file')).toThrow(
      'file is not a function folder'
    );
  });

  it('refuses _shared', () => {
    expect(() => functionDir(root, '_shared')).toThrow(
      '_shared is not a function'
    );
  });

  it('refuses a symlink', () => {
    symlinkSync(join(root, FUNCTIONS, 'one'), join(root, FUNCTIONS, 'link'));
    expect(() => functionDir(root, 'link')).toThrow(
      'functions/link is a symlink'
    );
  });
});

describe('errorLine', () => {
  it('takes the last line naming an error, past the progress lines', () => {
    expect(
      errorLine(
        'Bundling Function: desk-notify\nerror: Module not found x\nTry --debug\n'
      )
    ).toBe('error: Module not found x');
  });

  it('falls back to the last non-empty line', () => {
    expect(errorLine('\n  first \nlast\n')).toBe('last');
  });

  it('stands in for no output', () => {
    expect(errorLine('  \n')).toBe('no output');
  });
});
