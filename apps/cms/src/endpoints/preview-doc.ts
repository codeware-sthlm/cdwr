import {
  type PayloadRuntime,
  buildTenantConfig,
  getCustomThemes,
  getGeneralSiteSettings,
  getPageData,
  getPost,
  getTour
} from '@codeware/app-cms/data-access';
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { isTenant } from '@codeware/app-cms/util/misc';
import type {
  DocData,
  RenderableCollection
} from '@codeware/shared/util/payload-utils';
import {
  verifyPreviewToken,
  verifySignature
} from '@codeware/shared/util/signature';
import { StatusCodes, getReasonPhrase } from 'http-status-codes';
import {
  type Endpoint,
  type PayloadRequest,
  type TypedLocale,
  headersWithCors
} from 'payload';

/** The header headless sends the preview token in, kept out of access logs. */
export const PREVIEW_TOKEN_HEADER = 'x-preview-token';

type DraftFetcher = (
  runtime: PayloadRuntime,
  id: number,
  locale: TypedLocale
) => Promise<DocData | null>;

/**
 * How each renderable collection's draft is read. A record, so a collection
 * turned renderable fails the build here until it has one.
 */
const fetchers = {
  pages: async (runtime, id, locale) => {
    const data = await getPageData(runtime, id, { draft: true, locale });
    return (
      data && {
        collection: 'pages',
        doc: data.page,
        blocksData: data.blocksData
      }
    );
  },
  posts: async (runtime, id, locale) => {
    const doc = await getPost(runtime, id, { draft: true, locale });
    return doc && { collection: 'posts', doc };
  },
  tours: async (runtime, id, locale) => {
    const doc = await getTour(runtime, id, { draft: true, locale });
    return doc && { collection: 'tours', doc };
  }
} satisfies Record<RenderableCollection, DraftFetcher>;

const isRenderable = (
  collection: string | null
): collection is RenderableCollection =>
  collection !== null && Object.hasOwn(fetchers, collection);

/**
 * Every post's `authors` as ids, at any depth.
 *
 * The draft read skips access control, so a populated author is the whole user
 * document, email included, wherever a post turns up: the previewed post, a
 * post a page block links to, a listing. The site renders none of it.
 */
export const withAuthorIds = <T>(value: T): T => {
  if (Array.isArray(value)) {
    return value.map(withAuthorIds) as T;
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      key === 'authors' && Array.isArray(entry)
        ? entry.map((author) =>
            typeof author === 'object' && author !== null ? author.id : author
          )
        : withAuthorIds(entry)
    ])
  ) as T;
};

const refuse = (status: StatusCodes) =>
  Response.json({ error: getReasonPhrase(status) }, { status });

/**
 * The draft of one document, for a headless tenant's live preview.
 *
 * `GET /api/preview-doc?collection=pages&id=42&locale=en`, with the tenant api
 * key, a valid request signature, and the preview token the host admin minted
 * for that very document in the `x-preview-token` header. The token names the
 * tenant, collection, id and locale; each must match the request, so a token
 * opens nothing but the document it was minted for.
 *
 * Only the host serves it: a tenant app previews on its own origin through
 * `/api/preview`.
 *
 * @returns `DocData`, the shape `findDoc` returns, or 404 when the document
 * is gone
 */
export const previewDocEndpoint: Endpoint = {
  path: '/preview-doc',
  method: 'get',
  handler: async (req: PayloadRequest): Promise<Response> => {
    const { APP_MODE } = getEnv();

    if (APP_MODE.type !== 'host') {
      return refuse(StatusCodes.NOT_ACCEPTABLE);
    }

    // The tenant api key, never an admin session
    if (!isTenant(req.user)) {
      return refuse(StatusCodes.FORBIDDEN);
    }
    const tenant = req.user;

    const signature = verifySignature({
      headers: req.headers,
      secret: APP_MODE.signatureSecrets
    });
    if (!signature.success) {
      req.payload.logger.info(
        `[previewDoc] Signature verification failed: ${signature.error}`
      );
      return refuse(StatusCodes.FORBIDDEN);
    }

    const token = verifyPreviewToken({
      token: req.headers.get(PREVIEW_TOKEN_HEADER),
      secret: APP_MODE.signatureSecrets
    });
    if (!token.success) {
      req.payload.logger.info(`[previewDoc] ${tenant.slug}: ${token.error}`);
      return refuse(StatusCodes.FORBIDDEN);
    }

    const collection = req.searchParams.get('collection');
    const id = req.searchParams.get('id');
    const locale = req.searchParams.get('locale');

    if (!isRenderable(collection) || !id || !/^\d+$/.test(id) || !locale) {
      return refuse(StatusCodes.BAD_REQUEST);
    }

    const grant = token.payload;
    if (
      grant.tenant !== tenant.slug ||
      grant.collection !== collection ||
      grant.id !== id ||
      grant.locale !== locale ||
      // Minted by this admin, not by another deployment sharing the secret
      grant.origin !== new URL(req.payload.config.serverURL).origin
    ) {
      req.payload.logger.info(
        `[previewDoc] ${tenant.slug}: token for ${grant.tenant} ${grant.collection}/${grant.id} (${grant.locale}) refused for ${collection}/${id} (${locale})`
      );
      return refuse(StatusCodes.FORBIDDEN);
    }

    // A view of its own as the tenant: the draft read bypasses access control
    // and `resolveDraftQuery` scopes it to `tenantConfig.tenant` instead
    const payload = Object.assign(Object.create(req.payload), {
      authenticatedUser: tenant,
      tenant,
      asVisitor: false
    });
    const settings = await getGeneralSiteSettings({
      payload,
      tenantConfig: null
    });
    if (!settings) {
      return refuse(StatusCodes.NOT_FOUND);
    }
    const tenantConfig = buildTenantConfig({
      settings,
      customThemes: await getCustomThemes(
        { payload, tenantConfig: null },
        settings.customThemeIds
      ),
      tenant,
      locale: locale as TypedLocale
    });
    // A locale the site does not serve falls back to its default above
    if (tenantConfig.locale !== locale) {
      return refuse(StatusCodes.BAD_REQUEST);
    }

    const data = await fetchers[collection](
      { payload, tenantConfig },
      Number(id),
      tenantConfig.locale
    );

    if (!data) {
      return refuse(StatusCodes.NOT_FOUND);
    }

    return Response.json(withAuthorIds(data), {
      status: StatusCodes.OK,
      headers: headersWithCors({
        headers: new Headers({ 'Cache-Control': 'private, no-store' }),
        req
      })
    });
  }
};
