import { enumName } from '@codeware/app-cms/util/db';
import { lexicalEditor } from '@payloadcms/richtext-lexical';
import type { Block } from 'payload';

import { blockImages } from '../block-images';

/** The inline text features an alert body can use */
const alertFeatures = [
  'paragraph',
  'bold',
  'italic',
  'inlineCode',
  'link',
  'strikethrough',
  'underline'
];

/**
 * Alert block — a GitHub-style note, tip, important, warning or caution.
 *
 * Not the callout block, which is a call-to-action band.
 */
export const alertBlock: Block = {
  slug: 'alert',
  admin: {
    images: blockImages(
      'alert',
      'A bordered panel with an icon, a title and a line of text'
    )
  },
  interfaceName: 'AlertBlock',
  labels: {
    singular: { en: 'Alert', sv: 'Varning' },
    plural: { en: 'Alerts', sv: 'Varningar' }
  },
  fields: [
    {
      name: 'kind',
      type: 'select',
      label: { en: 'Kind', sv: 'Typ' },
      enumName: enumName('alert_kind'),
      required: true,
      defaultValue: 'note',
      options: [
        { label: { en: 'Note', sv: 'Notering' }, value: 'note' },
        { label: { en: 'Tip', sv: 'Tips' }, value: 'tip' },
        { label: { en: 'Important', sv: 'Viktigt' }, value: 'important' },
        { label: { en: 'Warning', sv: 'Varning' }, value: 'warning' },
        { label: { en: 'Caution', sv: 'Försiktighet' }, value: 'caution' }
      ]
    },
    {
      name: 'content',
      type: 'richText',
      label: { en: 'Content', sv: 'Innehåll' },
      required: true,
      editor: lexicalEditor({
        features: ({ rootFeatures }) =>
          rootFeatures.filter((feature) => alertFeatures.includes(feature.key))
      })
    }
  ]
};
