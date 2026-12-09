import { tenantHasMembersContent } from '@codeware/app-cms/data-access';
import {
  type LegalTemplateKind,
  convertMarkdownToLexical,
  renderLegalTemplate
} from '@codeware/app-cms/util/content-templates';
import { StatusCodes, getReasonPhrase } from 'http-status-codes';
import {
  type Endpoint,
  type PayloadRequest,
  addDataAndFileToRequest,
  headersWithCors
} from 'payload';

import { getSingleTenantIdFromHeaders } from '../components/admin/utils/tenant-where';
import { mayEditActiveTenant } from '../security/may-edit-active-tenant';
import { deploymentPrivacyFacts } from '../utils/deployment-privacy-facts';

/** Quoted in the starter text when the workspace has not set its own */
const FALLBACK_RETENTION_DAYS = 365;

const isKind = (value: unknown): value is LegalTemplateKind =>
  value === 'privacy' || value === 'terms';

/**
 * Create a privacy or terms page from the platform's starter template.
 *
 * A guide asked to write a privacy policy from an empty editor will either
 * skip it or paste something from a search result, and this is exactly the
 * text that matters when something goes wrong. So the platform supplies a
 * draft that describes what it actually does with a visitor's details — filled
 * in with the workspace's own name, contact address and retention periods, and
 * without sections about services this deployment does not use.
 *
 * Created **unpublished**, and the draft opens by saying it must be reviewed.
 * The relationship in Site Settings is filled in by the client rather than
 * here, so the editor still presses Save on a change they can see.
 */
export const createLegalPageEndpoint: Endpoint = {
  path: '/create-legal-page',
  method: 'post',
  handler: async (req: PayloadRequest): Promise<Response> => {
    const { payload, user } = req;

    if (!(await mayEditActiveTenant(req))) {
      return Response.json(
        { error: getReasonPhrase(StatusCodes.FORBIDDEN) },
        { status: StatusCodes.FORBIDDEN }
      );
    }

    await addDataAndFileToRequest(req);
    const body = (req.data ?? {}) as { kind?: unknown };

    if (!isKind(body.kind)) {
      return Response.json(
        { error: getReasonPhrase(StatusCodes.BAD_REQUEST) },
        { status: StatusCodes.BAD_REQUEST }
      );
    }

    try {
      // The one workspace the editor is in. Without it the draft could quote
      // another workspace's settings, or be created with no workspace at all
      const tenantId = getSingleTenantIdFromHeaders(req.headers, user);
      if (tenantId === null) {
        return Response.json(
          { error: 'Select a workspace before creating a legal page' },
          { status: StatusCodes.BAD_REQUEST }
        );
      }
      const tenantWhere = { tenant: { equals: tenantId } };

      const [{ docs }, tours, memberContent, tenant] = await Promise.all([
        payload.find({
          collection: 'site-settings',
          where: tenantWhere,
          depth: 0,
          limit: 1,
          overrideAccess: false,
          user,
          req
        }),
        // A workspace with no tours takes no signups, so the notice leaves them out
        payload.count({
          collection: 'tours',
          where: tenantWhere,
          overrideAccess: false,
          user,
          req
        }),
        // Members-only pages or posts mean members sign in, which sets cookies.
        // Strict: a failed count must not write a notice that leaves them out
        tenantHasMembersContent(payload, tenantId, { strict: true }),
        payload.findByID({
          collection: 'tenants',
          id: tenantId,
          depth: 0,
          select: { statsWebsiteId: true },
          overrideAccess: false,
          user,
          disableErrors: true,
          req
        })
      ]);

      const settings = docs[0];
      const contactEmail = settings?.footer?.contact?.find(
        (entry) => entry.platform === 'email'
      )?.email;
      // `all` is a read-time locale and cannot be written to; the draft is
      // created in English then, and the editor translates from there
      const locale = req.locale === 'sv' ? 'sv' : 'en';

      const { markdown, title } = renderLegalTemplate(body.kind, locale, {
        published: false,
        forms: true,
        tenantName: settings?.general?.appName ?? '',
        // The published page must not carry an editor's own address, so the
        // public contact from the footer is used, or none at all
        contactEmail: contactEmail ?? '',
        tourSignups: tours.totalDocs > 0,
        tourRetentionDays:
          settings?.tourSignups?.retentionDays ?? FALLBACK_RETENTION_DAYS,
        formsRetentionDays: settings?.forms?.retentionDays ?? null,
        // More than one theme gives visitors a selector, and their pick a cookie
        themeSwitch:
          (settings?.general?.themes?.length ?? 0) +
            (settings?.general?.customThemes?.length ?? 0) >
          1,
        memberSignIn: memberContent,
        ...deploymentPrivacyFacts(tenant?.statsWebsiteId)
      });

      const page = await payload.create({
        collection: 'pages',
        data: {
          name: title,
          slug: body.kind === 'privacy' ? 'privacy' : 'terms',
          layout: [
            {
              blockType: 'content',
              columns: [
                {
                  size: 'full',
                  richText: await convertMarkdownToLexical(
                    payload.config,
                    markdown
                  )
                }
              ]
            }
          ],
          // Nothing unreviewed can reach a visitor
          _status: 'draft',
          tenant: tenantId
        },
        depth: 0,
        draft: true,
        locale,
        overrideAccess: false,
        user,
        req
      });

      return Response.json(
        { id: page.id, slug: page.slug, title },
        {
          status: StatusCodes.OK,
          headers: headersWithCors({ headers: new Headers(), req })
        }
      );
    } catch (error) {
      payload.logger.error(`[createLegalPage] Create failed: ${String(error)}`);
      return Response.json(
        { error: getReasonPhrase(StatusCodes.INTERNAL_SERVER_ERROR) },
        { status: StatusCodes.INTERNAL_SERVER_ERROR }
      );
    }
  }
};
