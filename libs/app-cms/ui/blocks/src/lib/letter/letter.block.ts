import { sectionBandField } from '@codeware/app-cms/ui/fields';
import { multiTenantLinkFeature } from '@codeware/app-cms/ui/lexical';
import {
  BoldFeature,
  HeadingFeature,
  ItalicFeature,
  ParagraphFeature,
  lexicalEditor
} from '@payloadcms/richtext-lexical';
import type { Block } from 'payload';

import { blockImages } from '../block-images';

/**
 * Letter block — a personal note from a person to the site's visitors.
 *
 * A heading, a few paragraphs and an optional signature, set at a reading
 * width. The text editor is kept to what a letter needs: paragraphs, bold,
 * italic, links and small headings, with no blocks inside.
 */
export const letterBlock: Block = {
  slug: 'letter',
  admin: {
    images: blockImages(
      'letter',
      'A heading and lines of text above a small signature with a portrait'
    )
  },
  interfaceName: 'LetterBlock',
  labels: {
    singular: { en: 'Letter', sv: 'Brev' },
    plural: { en: 'Letters', sv: 'Brev' }
  },
  fields: [
    {
      name: 'heading',
      type: 'text',
      label: { en: 'Heading', sv: 'Rubrik' },
      localized: true
    },
    {
      name: 'text',
      type: 'richText',
      label: { en: 'Letter', sv: 'Brev' },
      localized: true,
      editor: lexicalEditor({
        features: [
          ParagraphFeature(),
          HeadingFeature({ enabledHeadingSizes: ['h2', 'h3'] }),
          BoldFeature(),
          ItalicFeature(),
          multiTenantLinkFeature()
        ]
      }),
      admin: {
        description: {
          en: 'Write it the way you would say it. A few short paragraphs read best.',
          sv: 'Skriv som du skulle säga det. Några korta stycken fungerar bäst.'
        }
      }
    },
    {
      name: 'signature',
      type: 'group',
      label: { en: 'Signature', sv: 'Underskrift' },
      admin: {
        description: {
          en: 'Optional. Only the parts you fill in are shown.',
          sv: 'Valfri. Bara de delar du fyller i visas.'
        }
      },
      fields: [
        {
          name: 'greeting',
          type: 'text',
          label: { en: 'Closing greeting', sv: 'Avslutande hälsning' },
          localized: true,
          admin: {
            description: {
              en: 'For example "Warm regards".',
              sv: 'Till exempel "Varma hälsningar".'
            }
          }
        },
        {
          type: 'row',
          fields: [
            {
              name: 'name',
              type: 'text',
              label: { en: 'Name', sv: 'Namn' },
              localized: true,
              admin: { width: '50%' }
            },
            {
              name: 'role',
              type: 'text',
              label: { en: 'Role', sv: 'Roll' },
              localized: true,
              admin: { width: '50%' }
            }
          ]
        },
        {
          name: 'portrait',
          type: 'upload',
          relationTo: 'media',
          filterOptions: { mimeType: { contains: 'image' } },
          label: { en: 'Portrait', sv: 'Porträtt' },
          admin: {
            description: {
              en: 'Shown as a round picture beside the name.',
              sv: 'Visas som en rund bild bredvid namnet.'
            }
          }
        },
        {
          name: 'signatureImage',
          type: 'upload',
          relationTo: 'media',
          filterOptions: { mimeType: { contains: 'image' } },
          label: {
            en: 'Handwritten signature',
            sv: 'Handskriven namnteckning'
          },
          admin: {
            description: {
              en: 'An image of your signature. A dark signature on a transparent background works best.',
              sv: 'En bild av din namnteckning. En mörk namnteckning på genomskinlig bakgrund fungerar bäst.'
            }
          }
        }
      ]
    },
    sectionBandField()
  ]
};
