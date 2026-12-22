import type { CollectionBeforeOperationHook } from 'payload';

/**
 * Drops the editor's crop and focal point from the cloud-storage plugin's own update.
 *
 * After an upload the plugin's `afterChange` hook updates the same document with the
 * same request, marked by `req.context.skipCloudStorage`. The request still carries
 * `?uploadEdits`, so Payload would apply the edits again: it fetches the stored file
 * back from its own url, which the CSRF check refuses for a private file, and a
 * public file would be cropped twice. The outer operation has already applied them.
 */
export const dropUploadEditsOnStorageUpdate: CollectionBeforeOperationHook = ({
  args,
  operation
}) => {
  const { req } = args;
  if (operation === 'update' && req?.context?.skipCloudStorage && req.query) {
    delete req.query.uploadEdits;
  }
  return args;
};
