import {
  sectionBandField,
  virtualComposeField
} from '@codeware/app-cms/ui/fields';
import type { Block } from 'payload';

import { blockImages } from '../block-images';

import { composeFilesHook } from './compose-files-field.hook';

/**
 * File area block to select which media collection files to show in the file area.
 */
export const fileAreaBlock: Block = {
  slug: 'file-area',
  admin: { images: blockImages('file-area', 'Four rows of files') },
  interfaceName: 'FileAreaBlock',
  labels: {
    plural: { en: 'File Areas', sv: 'Filytor' },
    singular: { en: 'File Area', sv: 'Filyta' }
  },
  fields: [
    {
      name: 'tags',
      type: 'relationship',
      relationTo: 'tags',
      label: {
        en: 'Tags',
        sv: 'Etiketter'
      },
      hasMany: true,
      admin: {
        description: {
          en: 'Select tags that represent the files to show in the file area. The tagged files need External access ticked to reach visitors.',
          sv: 'Välj etiketter som representerar de filer som ska visas i filytan. Filerna behöver ha Extern åtkomst ikryssad för att nå besökare.'
        }
      }
    },
    virtualComposeField({
      field: {
        name: 'files',
        type: 'array',
        fields: [
          {
            name: 'media',
            type: 'relationship',
            relationTo: 'media'
          }
        ]
      },
      value: composeFilesHook
    }),
    sectionBandField()
  ]
};
