import { forgetTenantReads } from '@codeware/app-cms/data-access';
import type { Tenant } from '@codeware/shared/util/payload-types';
import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook
} from 'payload';

/** A read of the tenant later in the same request sees the written row */
export const forgetTenantReadsAfterChange: CollectionAfterChangeHook<
  Tenant
> = ({ doc, req }) => {
  forgetTenantReads(req, doc.id);
  return doc;
};

/** A read of the tenant later in the same request finds it gone */
export const forgetTenantReadsAfterDelete: CollectionAfterDeleteHook<
  Tenant
> = ({ id, req }) => {
  forgetTenantReads(req, id);
};
