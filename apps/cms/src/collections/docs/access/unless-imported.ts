import type { Access, Where } from 'payload';

/** A doc the repo import owns carries the repo path it came from */
export const notImported: Where = { 'source.path': { exists: false } };

/**
 * Narrow an access control to docs that were not imported.
 *
 * An imported doc mirrors a file in a repo, so an edit in the admin would be
 * overwritten by the next import. The admin shows it read-only, and only the
 * import, which uses `overrideAccess`, changes or removes it.
 *
 * @param access - The access control to narrow
 */
export const unlessImported =
  (access: Access): Access =>
  async (args) => {
    const result = await access(args);

    if (!result) {
      return false;
    }

    return result === true ? notImported : { and: [result, notImported] };
  };
