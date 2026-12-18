import { getId } from '@codeware/app-cms/util/misc';
import type { Tenant } from '@codeware/shared/util/payload-types';
import type { FieldHook } from 'payload';

type TenantRef = Tenant | number | null | undefined;

/**
 * A draft save writes versions only, never the main row. The admin list reads
 * versions while the edit view reads the main row, so a tenant set while
 * drafting must reach the main row too, or tenant mode lists a document it
 * then cannot open. A publish already wrote it, so the hook then does no read.
 * A published row is left alone until the draft is published. A unique index
 * including the tenant is checked first, so a clash skips the write instead of
 * failing the draft save.
 */
export const syncDraftTenant: FieldHook<
  { id: number | string } & Record<string, unknown>,
  TenantRef
> = async ({ collection, data, operation, originalDoc, req, value }) => {
  if (
    operation !== 'update' ||
    !collection?.versions?.drafts ||
    data?.['_status'] !== 'draft'
  ) {
    return value;
  }

  const id = originalDoc?.id;
  if (id === undefined || id === null || value === undefined) return value;

  const tenant = value === null ? null : getId<Tenant>(value);

  const row = await req.payload.db.findOne<{
    id: number | string;
    tenant?: number | null;
    _status?: string | null;
  }>({
    collection: collection.slug,
    req,
    select: { tenant: true, _status: true },
    where: { id: { equals: id } }
  });
  if (!row) return value;

  // The live row of a published document must not change until the draft is published
  if (row._status === 'published') return value;

  const current = row.tenant ?? null;
  if (current === tenant) return value;

  // NULLs never clash in a unique index
  if (tenant !== null) {
    const uniqueIndexes =
      collection.indexes?.filter(
        (index) => index.unique && index.fields.includes('tenant')
      ) ?? [];

    for (const index of uniqueIndexes) {
      const others = index.fields.filter((field) => field !== 'tenant');
      const values = others.map(
        (field) => data?.[field] ?? originalDoc?.[field]
      );
      if (values.some((v) => v === undefined || v === null)) continue;

      const clash = await req.payload.db.findOne<{ id: number | string }>({
        collection: collection.slug,
        req,
        select: { id: true },
        where: {
          and: [
            { tenant: { equals: tenant } },
            ...others.map((field, i) => ({ [field]: { equals: values[i] } })),
            { id: { not_equals: id } }
          ]
        }
      });
      if (clash) {
        req.payload.logger.warn(
          `syncDraftTenant: skipped ${collection.slug} ${id}, tenant ${tenant} would clash on unique index (${index.fields.join(', ')})`
        );
        return value;
      }
    }
  }

  await req.payload.db.updateOne({
    id,
    collection: collection.slug,
    data: { tenant },
    req,
    returning: false
  });

  return value;
};
