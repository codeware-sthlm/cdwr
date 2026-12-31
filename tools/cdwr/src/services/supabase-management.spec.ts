import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  SupabaseApiError,
  accessToken,
  createSecretKey,
  decodeKeychain,
  deleteApiKey,
  getFunction,
  keyHash,
  keychainAccounts,
  listApiKeys,
  projectRef,
  runQuery
} from './supabase-management';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const answer = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

describe('keyHash', () => {
  it('is base64url sha256 without padding', () => {
    // sha256("abc")
    expect(keyHash('abc')).toBe('ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0');
  });
});

describe('decodeKeychain', () => {
  it("undoes go-keyring's base64 prefix", () => {
    const encoded = `go-keyring-base64:${Buffer.from('sbp_token').toString('base64')}\n`;
    expect(decodeKeychain(encoded)).toBe('sbp_token');
  });

  it('keeps a plain value', () => {
    expect(decodeKeychain('sbp_token\n')).toBe('sbp_token');
  });
});

describe('projectRef', () => {
  it('reads the ref from the project url', () => {
    expect(projectRef('https://abcdefghijklmnopqrst.supabase.co/')).toBe(
      'abcdefghijklmnopqrst'
    );
  });

  it('refuses another host', () => {
    expect(() => projectRef('https://example.com')).toThrow(
      'not a <ref>.supabase.co address'
    );
  });
});

describe('accessToken', () => {
  let home: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'supabase-home-'));
  });

  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it('takes SUPABASE_ACCESS_TOKEN first', async () => {
    await expect(
      accessToken({ SUPABASE_ACCESS_TOKEN: ' sbp_x ' }, 'linux', home)
    ).resolves.toBe('sbp_x');
  });

  it('reads the file supabase login writes without a keyring', async () => {
    mkdirSync(join(home, '.supabase'));
    writeFileSync(join(home, '.supabase/access-token'), 'sbp_file\n');
    await expect(accessToken({}, 'linux', home)).resolves.toBe('sbp_file');
  });

  it('fails without one', async () => {
    await expect(accessToken({}, 'linux', home)).rejects.toThrow(
      'supabase login'
    );
  });
});

describe('keychainAccounts', () => {
  it('tries the profile, then the account older CLIs used', () => {
    expect(keychainAccounts({})).toEqual(['supabase', 'access-token']);
    expect(keychainAccounts({ SUPABASE_PROFILE: 'work' })).toEqual([
      'work',
      'access-token'
    ]);
  });
});

describe('the API', () => {
  it('lists keys unrevealed with the token as bearer', async () => {
    fetchMock.mockResolvedValue(
      answer(200, [{ id: 'k', name: 'default', type: 'secret', hash: 'h' }])
    );
    await expect(listApiKeys('tok', 'ref')).resolves.toEqual([
      { id: 'k', name: 'default', type: 'secret', hash: 'h' }
    ]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.supabase.com/v1/projects/ref/api-keys?reveal=false'
    );
    expect(init.headers).toEqual({ authorization: 'Bearer tok' });
  });

  it('creates a service_role secret key and returns its value', async () => {
    fetchMock.mockResolvedValue(
      answer(201, { id: 'new', api_key: 'sb_secret_v', name: 'n' })
    );
    await expect(
      createSecretKey('tok', 'ref', { name: 'n', description: 'd' })
    ).resolves.toEqual({ id: 'new', value: 'sb_secret_v' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.supabase.com/v1/projects/ref/api-keys?reveal=true'
    );
    expect(JSON.parse(String(init.body))).toEqual({
      type: 'secret',
      name: 'n',
      description: 'd',
      secret_jwt_template: { role: 'service_role' }
    });
  });

  it('deletes a key by id', async () => {
    fetchMock.mockResolvedValue(answer(200, { id: 'old' }));
    await deleteApiKey('tok', 'ref', 'old');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.supabase.com/v1/projects/ref/api-keys/old');
    expect(init.method).toBe('DELETE');
  });

  it('runs a query as a POST with the statement in the body', async () => {
    fetchMock.mockResolvedValue(answer(201, [{ role_exists: true }]));
    await expect(runQuery('tok', 'ref', 'select 1;')).resolves.toEqual([
      { role_exists: true }
    ]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.supabase.com/v1/projects/ref/database/query');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      authorization: 'Bearer tok',
      'content-type': 'application/json'
    });
    expect(JSON.parse(String(init.body))).toEqual({ query: 'select 1;' });
  });

  it('fails a query without echoing the statement', async () => {
    fetchMock.mockResolvedValue(
      answer(400, {
        message: 'syntax error',
        query: "ALTER ROLE x PASSWORD 'SCRAM-SHA-256$secret'"
      })
    );
    const error = await runQuery(
      'tok',
      'ref',
      "ALTER ROLE x PASSWORD 'SCRAM-SHA-256$secret'"
    ).catch((e: unknown) => e);
    expect(String(error)).toBe(
      'SupabaseApiError: Supabase database query answered 400: syntax error'
    );
  });

  it('reads an empty answer as no rows', async () => {
    fetchMock.mockResolvedValue(answer(201, undefined));
    await expect(runQuery('tok', 'ref', 'alter role x;')).resolves.toEqual([]);
    fetchMock.mockResolvedValue(answer(201, []));
    await expect(runQuery('tok', 'ref', 'alter role x;')).resolves.toEqual([]);
  });

  it('refuses an answer that is not rows', async () => {
    fetchMock.mockResolvedValue(answer(201, { rows: [] }));
    await expect(runQuery('tok', 'ref', 'select 1;')).rejects.toThrow(
      'unknown shape'
    );
  });

  it('reads a deployed function by slug', async () => {
    fetchMock.mockResolvedValue(
      answer(200, { slug: 'fn', version: 4, status: 'ACTIVE', id: 'x' })
    );
    await expect(getFunction('tok', 'ref', 'fn')).resolves.toMatchObject({
      slug: 'fn',
      version: 4
    });
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe('https://api.supabase.com/v1/projects/ref/functions/fn');
  });

  it('reads a function that is not deployed as null', async () => {
    fetchMock.mockResolvedValue(answer(404, { message: 'Function not found' }));
    await expect(getFunction('tok', 'ref', 'fn')).resolves.toBeNull();
  });

  it('rethrows any other function read failure', async () => {
    fetchMock.mockResolvedValue(answer(401, { message: 'Unauthorized' }));
    await expect(getFunction('tok', 'ref', 'fn')).rejects.toBeInstanceOf(
      SupabaseApiError
    );
  });

  it("fails with the API's message, never the token", async () => {
    fetchMock.mockResolvedValue(answer(401, { message: 'Unauthorized' }));
    const error = await listApiKeys('tok', 'ref').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SupabaseApiError);
    expect(String(error)).toBe(
      'SupabaseApiError: Supabase api-key list answered 401: Unauthorized'
    );
  });
});
