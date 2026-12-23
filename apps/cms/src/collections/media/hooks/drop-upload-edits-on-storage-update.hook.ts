import type { CollectionBeforeOperationHook } from 'payload';

/**
 * Drops the editor's crop and focal point from the cloud-storage plugin's own update.
 *
 * After an upload the plugin's `afterChange` hook updates the same document with the
 * same request, marked by `req.context.skipCloudStorage`. The request still carries
 * `?uploadEdits`, so Payload would apply the edits again to the file the outer
 * operation has already cropped. Fetching the stored file back is authorised by
 * `externalFileHeaders`; this hook only stops the second crop.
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
