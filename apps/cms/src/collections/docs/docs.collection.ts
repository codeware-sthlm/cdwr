import { visibilityField } from '@codeware/app-cms/ui/fields';
import { multiTenantLinkFeature } from '@codeware/app-cms/ui/lexical';
import { adminGroups } from '@codeware/app-cms/util/definitions';
import { filterByTenantScope } from '@codeware/app-cms/util/filters';
import { DOC_SEARCH_TEXT_MAX_LENGTH } from '@codeware/shared/util/docs/search';
import {
  BlocksFeature,
  EXPERIMENTAL_TableFeature,
  lexicalEditor
} from '@payloadcms/richtext-lexical';
import type { CollectionConfig, Where } from 'payload';

import { userOnlyAccess } from '../../security/user-only-access';
import { userOrApiKeyAccess } from '../../security/user-or-api-key-access';

import { membersNeedSecondFactor } from './access/members-need-second-factor';
import { unlessImported } from './access/unless-imported';
import { searchTextHook } from './hooks/search-text';

/**
 * Docs collection
 *
 * Technical documentation, usually imported from markdown in a repo. An
 * imported doc keeps its repo path and commit in `source` and is read-only in
 * the admin.
 */
const docs: CollectionConfig<'docs'> = {
  slug: 'docs',
  admin: {
    group: adminGroups.content,
    defaultColumns: ['title', 'path', 'updatedAt', '_status'],
    useAsTitle: 'title',
    description: {
      en: 'Technical documentation, organised in a tree. Docs imported from a repo are read-only here.',
      sv: 'Teknisk dokumentation, ordnad i ett träd. Dokument som importerats från ett repo kan bara läsas här.'
    }
  },
  access: {
    read: membersNeedSecondFactor(
      userOrApiKeyAccess({ hasStatus: true, hasVisibility: true })
    ),
    readVersions: membersNeedSecondFactor(
      userOnlyAccess({ tenantPath: 'version.tenant' }),
      { versions: true }
    ),
    create: userOnlyAccess(),
    // A write answers with the doc, so it needs the second factor as a read does
    update: membersNeedSecondFactor(unlessImported(userOnlyAccess())),
    delete: membersNeedSecondFactor(unlessImported(userOnlyAccess()))
  },
  labels: {
    singular: { en: 'Doc', sv: 'Dokument' },
    plural: { en: 'Docs', sv: 'Dokument' }
  },
  // One path per tenant, so a link to a doc stays stable
  indexes: [{ fields: ['tenant', 'path'], unique: true }],
  fields: [
    {
      name: 'title',
      label: { en: 'Title', sv: 'Titel' },
      type: 'text',
      required: true
    },
    {
      type: 'row',
      fields: [
        {
          name: 'path',
          label: { en: 'Path', sv: 'Sökväg' },
          type: 'text',
          required: true,
          index: true,
          admin: {
            description: {
              en: 'Where the doc lives under /docs, such as agent-queue/map.',
              sv: 'Var dokumentet ligger under /docs, till exempel agent-queue/map.'
            }
          }
        },
        visibilityField()
      ]
    },
    {
      type: 'row',
      fields: [
        {
          name: 'parent',
          label: { en: 'Parent', sv: 'Förälder' },
          type: 'relationship',
          relationTo: 'docs',
          // A doc of the same tenant, never the doc itself
          filterOptions: ({ data, id, req }) => {
            const tenant =
              typeof data?.['tenant'] === 'object'
                ? data['tenant']?.id
                : data?.['tenant'];
            const constraints: Array<Where> = [
              tenant
                ? { tenant: { equals: tenant } }
                : filterByTenantScope(req, 'docs')
            ];
            if (id) {
              constraints.push({ id: { not_equals: id } });
            }
            return { and: constraints };
          }
        },
        {
          name: 'order',
          label: { en: 'Order', sv: 'Ordning' },
          type: 'number',
          admin: {
            step: 1,
            description: {
              en: 'Lower comes first among docs with the same parent.',
              sv: 'Lägre kommer först bland dokument med samma förälder.'
            }
          }
        }
      ]
    },
    {
      name: 'content',
      type: 'richText',
      label: false,
      editor: lexicalEditor({
        features: ({ rootFeatures }) => [
          ...rootFeatures,
          BlocksFeature({ blocks: ['alert', 'code', 'image', 'mermaid'] }),
          // Imported docs carry GFM tables
          EXPERIMENTAL_TableFeature(),
          multiTenantLinkFeature()
        ]
      }),
      admin: {
        disableListColumn: true,
        disableListFilter: true
      }
    },
    {
      // The markdown the content was imported from, kept for search and diffs
      name: 'markdown',
      type: 'textarea',
      // Payload's default limit of 40,000 characters is too small for a long doc
      maxLength: 1_000_000,
      admin: {
        hidden: true
      }
    },
    {
      // What the docs search matches, made from the title and body on save
      name: 'searchText',
      type: 'textarea',
      // Payload's default limit of 40,000 characters is too small for a long
      // doc; the hook cuts the text to this length
      maxLength: DOC_SEARCH_TEXT_MAX_LENGTH,
      // Read by the search's SQL only: no read ships it to a client
      access: {
        read: () => false,
        create: () => false,
        update: () => false
      },
      admin: {
        hidden: true
      },
      hooks: {
        beforeChange: [searchTextHook]
      }
    },
    {
      name: 'source',
      type: 'group',
      label: { en: 'Source', sv: 'Källa' },
      // Only the import writes it, with `overrideAccess`: a source set through
      // the API would lock any doc, or pass a hand-made one off as imported
      access: {
        create: () => false,
        update: () => false
      },
      admin: {
        readOnly: true,
        description: {
          en: 'Set by the import. A doc with a source is read-only.',
          sv: 'Sätts av importen. Ett dokument med en källa kan bara läsas.'
        }
      },
      fields: [
        {
          type: 'row',
          fields: [
            {
              name: 'path',
              label: { en: 'Repo path', sv: 'Sökväg i repot' },
              type: 'text'
            },
            {
              name: 'commit',
              label: { en: 'Commit', sv: 'Commit' },
              type: 'text'
            },
            {
              name: 'committedAt',
              label: { en: 'Last commit', sv: 'Senaste commit' },
              type: 'date',
              admin: {
                date: { pickerAppearance: 'dayAndTime' }
              }
            }
          ]
        }
      ]
    }
  ],
  versions: {
    drafts: {
      autosave: {
        interval: 3000
      }
    }
  }
};

export default docs;
