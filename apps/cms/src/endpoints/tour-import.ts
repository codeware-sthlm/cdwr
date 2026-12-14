import { formatSlugText } from '@codeware/app-cms/ui/fields';
import { convertMarkdownToLexical } from '@codeware/app-cms/util/content-templates';
import {
  type TourImport,
  isSlug,
  parseTourImport,
  quoteAll
} from '@codeware/shared/util/seed';
import { StatusCodes, getReasonPhrase } from 'http-status-codes';
import {
  type Endpoint,
  type PayloadRequest,
  ValidationError,
  addDataAndFileToRequest,
  headersWithCors
} from 'payload';

import { getSingleTenantIdFromHeaders } from '../components/admin/utils/tenant-where';
import { mayEditActiveTenant } from '../security/may-edit-active-tenant';
import {
  readPlaceKinds,
  readWorkspaceLocale
} from '../utils/tour-import-locale';

const badRequest = (problems: Array<string>): Response =>
  Response.json({ problems }, { status: StatusCodes.BAD_REQUEST });

/** Every name the import points at, so one read finds the places that exist */
const namedPlaces = ({ places, tour }: TourImport): Array<string> => [
  ...new Set([
    ...(places ?? []).map(({ name }) => name),
    ...(tour.itinerary ?? []).flatMap((day) => day.places ?? [])
  ])
];

/**
 * Create the places and a draft tour from a tour an editor pasted as JSON.
 *
 * The text is written by Claude from the editor's programme, so every problem
 * is collected and sent back at once, phrased to be pasted back to Claude. The
 * checks run before anything is written, and the writes land whole or not at
 * all. The tour is a draft with no header image: the editor picks the image,
 * and nothing unreviewed reaches a visitor.
 *
 * A place that already has the name in the workspace is reused as it is, never
 * updated.
 */
export const tourImportEndpoint: Endpoint = {
  path: '/tour-import',
  method: 'post',
  handler: async (req: PayloadRequest): Promise<Response> => {
    const { payload, user } = req;

    if (!(await mayEditActiveTenant(req))) {
      return Response.json(
        { error: getReasonPhrase(StatusCodes.FORBIDDEN) },
        { status: StatusCodes.FORBIDDEN }
      );
    }

    // The one workspace the editor is in; the tour and its places belong there
    const tenantId = getSingleTenantIdFromHeaders(req.headers, user);
    if (tenantId === null) {
      return badRequest(['(root): select a workspace before importing a tour']);
    }

    await addDataAndFileToRequest(req);
    const body = (req.data ?? {}) as { text?: unknown };

    if (typeof body.text !== 'string') {
      return badRequest(['(root): no text was sent']);
    }

    const parsed = parseTourImport(body.text);
    if (!parsed.ok) {
      return badRequest(parsed.problems);
    }
    const { data } = parsed;
    const { tour } = data;

    // Started only once the checks pass, so a refusal has nothing to roll back
    let transactionID: Awaited<ReturnType<typeof payload.db.beginTransaction>> =
      null;

    // The place being created, or -1 while the tour itself is
    let placeIndex = -1;

    try {
      const problems: Array<string> = [];
      const tenantWhere = { tenant: { equals: tenantId } };
      const slug = resolveSlug(tour);
      // A title of only dashes or symbols formats to something that is no slug
      const validSlug = isSlug(slug);

      const [kinds, existing, sameSlug, locale] = await Promise.all([
        readPlaceKinds({ payload, user, req }),
        payload.find({
          collection: 'places',
          where: {
            and: [tenantWhere, { name: { in: namedPlaces(data) } }]
          },
          depth: 0,
          pagination: false,
          overrideAccess: false,
          user,
          req
        }),
        validSlug
          ? payload.find({
              collection: 'tours',
              where: {
                and: [tenantWhere, { slug: { equals: slug } }]
              },
              depth: 0,
              limit: 1,
              draft: true,
              overrideAccess: false,
              user,
              req
            })
          : null,
        readWorkspaceLocale({ payload, user, req }, tenantId)
      ]);

      const placeIds = new Map<string, number>();
      for (const place of existing.docs) {
        if (!placeIds.has(place.name)) {
          placeIds.set(place.name, place.id);
        }
      }

      const toCreate = (data.places ?? []).flatMap((place, index) => {
        if (placeIds.has(place.name)) {
          return [];
        }
        const kind = kinds.get(place.kind);
        if (kind === undefined) {
          problems.push(
            `places[${index}].kind: unknown kind ${JSON.stringify(place.kind)}; use one of ${quoteAll([...kinds.keys()])}`
          );
          return [];
        }
        return [{ place, kind, index }];
      });

      const pasted = new Set((data.places ?? []).map(({ name }) => name));
      (tour.itinerary ?? []).forEach((day, dayIndex) =>
        (day.places ?? []).forEach((name, placeIndex) => {
          if (!pasted.has(name) && !placeIds.has(name)) {
            problems.push(
              `tour.itinerary[${dayIndex}].places[${placeIndex}]: no place named ${JSON.stringify(name)} in places or in the workspace`
            );
          }
        })
      );

      if (!validSlug) {
        problems.push(
          `tour.slug: no slug could be made from the title ${JSON.stringify(tour.title)}; give the tour a slug like "vinresa-tyskland-2027"`
        );
      } else if (sameSlug && sameSlug.totalDocs > 0) {
        problems.push(
          `tour.slug: a tour with the slug ${JSON.stringify(slug)} already exists in this workspace; change the slug or delete that tour first`
        );
      }

      if (problems.length > 0) {
        return badRequest(problems);
      }

      transactionID = (await payload.db.beginTransaction()) ?? null;
      if (transactionID) {
        req.transactionID = transactionID;
      }

      for (const { place, kind, index } of toCreate) {
        placeIndex = index;
        const created = await payload.create({
          collection: 'places',
          data: {
            name: place.name,
            kind,
            ...(place.note && { note: place.note }),
            ...(place.url && { url: place.url }),
            tenant: tenantId
          },
          depth: 0,
          locale,
          overrideAccess: false,
          user,
          req
        });
        placeIds.set(place.name, created.id);
      }

      placeIndex = -1;
      const created = await payload.create({
        collection: 'tours',
        data: {
          _status: 'draft',
          tenant: tenantId,
          title: tour.title,
          slug,
          summary: tour.summary,
          destination: tour.destination,
          duration: tour.duration,
          intent: tour.intent ?? 'interest',
          departureDate: tour.departureDate,
          bookingDeadline: tour.bookingDeadline,
          departureNote: tour.departureNote,
          price: tour.price,
          currency: tour.currency,
          included: tour.included?.map((item) => ({ item })),
          notIncluded: tour.notIncluded?.map((item) => ({ item })),
          itinerary: tour.itinerary?.map((day) => ({
            title: day.title,
            description: day.description,
            places: day.places?.flatMap((name) => placeIds.get(name) ?? [])
          })),
          content: tour.content
            ? await convertMarkdownToLexical(payload.config, tour.content)
            : undefined,
          meta: tour.meta
        },
        depth: 0,
        draft: true,
        locale,
        overrideAccess: false,
        user,
        req
      });

      if (transactionID) {
        await payload.db.commitTransaction(transactionID);
      }

      return Response.json(
        {
          id: created.id,
          title: created.title,
          heroImageNote: tour.heroImage ?? null,
          placesCreated: toCreate.length,
          placesReused: placeIds.size - toCreate.length
        },
        {
          status: StatusCodes.OK,
          headers: headersWithCors({ headers: new Headers(), req })
        }
      );
    } catch (error) {
      if (transactionID) {
        await payload.db.rollbackTransaction(transactionID);
      }

      payload.logger.error(`[tourImport] Import failed: ${String(error)}`);

      if (error instanceof ValidationError) {
        const prefix = placeIndex >= 0 ? `places[${placeIndex}]` : 'tour';
        return badRequest(
          error.data.errors.map(
            ({ path, message }) => `${prefix}.${path}: ${message}`
          )
        );
      }
      return Response.json(
        { error: getReasonPhrase(StatusCodes.INTERNAL_SERVER_ERROR) },
        { status: StatusCodes.INTERNAL_SERVER_ERROR }
      );
    }
  }
};

/** The slug the cms would give the tour: the one named, else made from the title */
function resolveSlug(tour: TourImport['tour']): string {
  return tour.slug ?? formatSlugText(tour.title);
}
