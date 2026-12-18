import { publicVisibilityWhere } from '@codeware/shared/util/payload-utils';
import { describe, expect, it, vi } from 'vitest';

import type {
  AuthenticatedPayload,
  PayloadRuntime
} from '../payload-runtime.types';

import { docsTsQuery, plainSnippet, searchDocs } from './search-docs';

vi.mock('@payloadcms/db-postgres', () => {
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: Array<unknown>) => ({
      text: strings.join('?'),
      values
    }),
    { join: (parts: Array<unknown>) => parts }
  );
  return { sql };
});

describe('docsTsQuery', () => {
  it('matches an identifier whole or by all its parts', () => {
    expect(docsTsQuery('getTenantContext')).toBe(
      '(gettenantcontext:* | (get & tenant & context:*))'
    );
  });

  it('turns a hyphenated name and a flag into the same tokens', () => {
    expect(docsTsQuery('apply-site now')).toBe(
      '(applysite | (apply & site)) & now:*'
    );
    expect(docsTsQuery('--dry-run')).toBe('(dryrun:* | (dry & run:*))');
  });

  it('makes the last word a prefix, so a half-typed name hits', () => {
    expect(docsTsQuery('getTen')).toBe('(getten:* | (get & ten:*))');
  });

  it('needs every part of a path to match', () => {
    expect(docsTsQuery('apps/cms')).toBe('apps & cms:*');
  });

  it('never passes tsquery syntax through', () => {
    expect(docsTsQuery("a & b | !c ' :*")).toBe('a & b & c:*');
    expect(docsTsQuery('& | ! ()')).toBeNull();
  });
});

describe('plainSnippet', () => {
  it('drops hit markers and markdown syntax', () => {
    expect(
      plainSnippet('## Run <<apply-site>> with `--dry-run`\n**now**')
    ).toBe('Run apply-site with --dry-run now');
  });
});

describe('searchDocs', () => {
  const member = {
    id: 1,
    role: 'user',
    tenants: [{ tenant: 42 }]
  } as unknown as AuthenticatedPayload['authenticatedUser'];

  function setup(
    authenticatedUser: AuthenticatedPayload['authenticatedUser'],
    kept: Array<{ id: number; title: string; path: string }>
  ) {
    const execute = vi
      .fn()
      // Full text ranks 3, then 1
      .mockResolvedValueOnce({ rows: [{ id: 3 }, { id: 1 }] })
      // Trigram fallback adds 2 and repeats 1
      .mockResolvedValueOnce({ rows: [{ id: 1 }, { id: 2 }] })
      // Snippets
      .mockResolvedValueOnce({
        rows: kept.map(({ id }) => ({ id, snippet: `about <<${id}>>` }))
      });
    const find = vi.fn().mockResolvedValue({ docs: kept });
    const runtime = {
      payload: {
        authenticatedUser,
        asVisitor: true,
        tenant: null,
        db: { tables: { docs: {} }, drizzle: {}, execute },
        find
      } as unknown as AuthenticatedPayload,
      tenantConfig: { tenant: { id: 42 } } as PayloadRuntime['tenantConfig']
    };
    return { runtime, execute, find };
  }

  it('reads the candidates through the docs read, as a doc page does', async () => {
    const { runtime, find } = setup(null, []);

    await searchDocs(runtime, 'getTenantContext');

    const args = find.mock.calls[0][0];
    expect(args.overrideAccess).toBe(true);
    expect(JSON.stringify(args.where)).toContain(
      JSON.stringify({ id: { in: [3, 1, 2] } })
    );
    expect(JSON.stringify(args.where)).toContain(
      JSON.stringify({ tenant: { equals: 42 } })
    );
    expect(JSON.stringify(args.where)).toContain(
      JSON.stringify(publicVisibilityWhere)
    );
  });

  it('leaves visibility to access control for a signed-in member', async () => {
    const { runtime, find } = setup(member, []);

    await searchDocs(runtime, 'getTenantContext');

    const args = find.mock.calls[0][0];
    expect(args.overrideAccess).toBe(false);
    expect(args.user).toBe(member);
    expect(JSON.stringify(args.where)).not.toContain(
      JSON.stringify(publicVisibilityWhere)
    );
  });

  it('keeps the rank order and shows only what the read kept', async () => {
    const { runtime } = setup(null, [
      { id: 1, title: 'One', path: 'one' },
      { id: 3, title: 'Three', path: 'three' }
    ]);

    expect(await searchDocs(runtime, 'getTenantContext')).toEqual([
      { title: 'Three', path: 'three', snippet: 'about 3' },
      { title: 'One', path: 'one', snippet: 'about 1' }
    ]);
  });

  it('scopes the ranking to the served tenant', async () => {
    const { runtime, execute } = setup(null, []);

    await searchDocs(runtime, 'getTenantContext');

    expect(execute.mock.calls[0][0].sql.values).toContain(42);
  });

  it('searches nothing for a short query or without a served tenant', async () => {
    const short = setup(null, []);
    expect(await searchDocs(short.runtime, 'a')).toEqual([]);
    expect(short.execute).not.toHaveBeenCalled();

    const none = setup(null, []);
    none.runtime.tenantConfig = null;
    expect(await searchDocs(none.runtime, 'getTenantContext')).toEqual([]);
    expect(none.execute).not.toHaveBeenCalled();
  });
});
