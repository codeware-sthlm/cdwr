import { canEditIn } from '@codeware/app-cms/util/misc';
import { tourImportInstruction } from '@codeware/shared/util/seed';
import type { ServerProps } from 'payload';
import React from 'react';

import {
  readPlaceKinds,
  readWorkspaceLocale
} from '../../../utils/tour-import-locale';
import { getSingleTenantId } from '../utils/tenant-where';

import { TourImport as TourImportDialog } from './TourImport.client';

/**
 * The button above the tours list that imports a tour written by Claude.
 *
 * A server component so the instruction names the places and kinds the
 * viewer can see in their own workspace — Claude is told to reuse those by
 * name, and the client half never holds more than the finished text. Renders
 * nothing without a single workspace to write to, or without the right to
 * edit in it.
 */
const TourImport: React.FC<ServerProps> = async ({ payload, user }) => {
  const tenantId = await getSingleTenantId(user);
  if (tenantId === null || !canEditIn(user ?? null, tenantId)) {
    return null;
  }

  const [places, kinds, locale] = await Promise.all([
    payload.find({
      collection: 'places',
      where: { tenant: { equals: tenantId } },
      select: { name: true },
      sort: 'name',
      depth: 0,
      pagination: false,
      overrideAccess: false,
      user
    }),
    readPlaceKinds({ payload, user }),
    readWorkspaceLocale({ payload, user }, tenantId)
  ]);

  const instruction = tourImportInstruction({
    locale: locale === 'sv' ? 'sv' : 'en',
    placeNames: places.docs.map(({ name }) => name),
    placeKinds: [...kinds.keys()]
  });

  return <TourImportDialog instruction={instruction} />;
};

export default TourImport;
