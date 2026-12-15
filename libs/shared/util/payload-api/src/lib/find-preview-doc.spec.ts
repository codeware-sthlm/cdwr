import { afterEach, describe, expect, it, vi } from 'vitest';

import { findPreviewDoc } from './find-preview-doc';

const grant = { token: 'tok.en', collection: 'pages', id: '42', locale: 'sv' };
const options = {
  apiUrl: 'https://cms.test',
  locale: 'sv' as const,
  tenantApiKey: 'key'
};

const respond = (status: number, body?: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body ?? {}), { status }))
  );

describe('findPreviewDoc', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the document in the query and the token in a header', async () => {
    const data = { collection: 'pages', doc: { id: 42 } };
    respond(200, data);

    await expect(findPreviewDoc(grant, options)).resolves.toEqual(data);

    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe(
      'https://cms.test/api/preview-doc?collection=pages&id=42&locale=sv'
    );
    expect(init?.method).toBe('GET');
    expect(init?.headers).toMatchObject({
      'x-preview-token': 'tok.en',
      Authorization: expect.stringContaining('key')
    });
  });

  it('is a miss when the document is gone', async () => {
    respond(404);

    await expect(findPreviewDoc(grant, options)).resolves.toBeNull();
  });

  it('throws when the cms refuses', async () => {
    respond(403);

    await expect(findPreviewDoc(grant, options)).rejects.toThrow(
      "Error fetching preview of 'pages/42'"
    );
  });
});
