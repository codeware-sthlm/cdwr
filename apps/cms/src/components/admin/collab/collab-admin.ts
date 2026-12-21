import type { CollectionConfig } from 'payload';

/**
 * Admin options showing who else has the document open, with their focus and
 * pointer. Spread into the collection's `admin`.
 */
export const collabAdmin = () =>
  ({
    components: {
      edit: {
        beforeDocumentControls: [
          '@codeware/apps/cms/components/admin/collab/CollabPresence'
        ]
      }
    }
  }) satisfies NonNullable<CollectionConfig['admin']>;
