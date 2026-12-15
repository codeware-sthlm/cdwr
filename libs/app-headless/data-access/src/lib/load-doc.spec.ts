import { findDoc, findPreviewDoc } from '@codeware/shared/util/payload-api';

import { loadDocData } from './load-doc';
import { testContext } from './test-context';

vi.mock('@codeware/shared/util/payload-api');

const grant = {
  token: 'tok.en',
  collection: 'pages',
  id: '42',
  locale: 'sv',
  origin: 'https://admin.test'
};

const draft = { collection: 'pages', doc: { id: 42, slug: 'new-slug' } };
const published = { collection: 'pages', doc: { id: 42, slug: 'about' } };

describe('loadDocData', () => {
  beforeEach(() => {
    vi.mocked(findDoc)
      .mockReset()
      .mockResolvedValue(published as never);
    vi.mocked(findPreviewDoc)
      .mockReset()
      .mockResolvedValue(draft as never);
  });

  it('reads the draft through a verified preview, whatever the slug', async () => {
    const result = await loadDocData(() => testContext({ preview: grant }), {
      splat: 'old-slug',
      locale: 'en',
      preview: true
    });

    expect(result).toEqual({
      ok: true,
      docJson: JSON.stringify(draft),
      preview: { origin: 'https://admin.test' }
    });
    expect(findPreviewDoc).toHaveBeenCalledWith(
      grant,
      expect.objectContaining({ locale: 'sv' })
    );
    expect(findDoc).not.toHaveBeenCalled();
  });

  it.each([
    ['the input is not a preview', grant, 'about', false],
    ['the request has no grant', null, 'about', true],
    ['the collection differs from the grant', grant, 'posts/x', true],
    [
      'the grant locale is not served',
      { ...grant, locale: 'fr' },
      'about',
      true
    ]
  ])('reads the published doc when %s', async (_, ctxGrant, splat, preview) => {
    const result = await loadDocData(() => testContext({ preview: ctxGrant }), {
      splat,
      locale: 'en',
      preview
    });

    expect(result).toEqual({
      ok: true,
      docJson: JSON.stringify(published),
      preview: null
    });
    expect(findPreviewDoc).not.toHaveBeenCalled();
  });

  it('is a failure when the draft cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {
      // silence
    });
    vi.mocked(findPreviewDoc).mockRejectedValue(new Error('403'));

    await expect(
      loadDocData(() => testContext({ preview: grant }), {
        splat: 'about',
        locale: 'en',
        preview: true
      })
    ).resolves.toMatchObject({ ok: false });

    error.mockRestore();
  });

  it('is a miss, without asking the cms, for an unresolvable path', async () => {
    const result = await loadDocData(() => testContext(), {
      splat: '',
      locale: 'en',
      preview: false
    });

    expect(result).toEqual({ ok: true, docJson: null, preview: null });
    expect(findDoc).not.toHaveBeenCalled();
  });

  it('logs and returns a failure when the context cannot be built', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {
      // silence
    });
    const boom = new Error('no env');

    await expect(
      loadDocData(
        () => {
          throw boom;
        },
        { splat: 'about', locale: 'en', preview: false }
      )
    ).resolves.toEqual({
      ok: false,
      message: 'Unable to load the page. Please try again later.'
    });
    expect(error).toHaveBeenCalledWith('Failed to load document:', boom);

    error.mockRestore();
  });
});
