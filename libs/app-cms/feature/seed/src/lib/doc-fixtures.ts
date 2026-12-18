import type { DocFixture } from './local-api/ensure-doc';

/**
 * Docs the e2e suite and local development search through, by tenant.
 *
 * Only the two sites that exist for the suite: the production definitions
 * carry no fixtures. Each word that is unique to one doc lets the docs search
 * spec tell, by a query, whether that doc was visible to a visitor.
 */
export const DOC_FIXTURES: Record<string, ReadonlyArray<DocFixture>> = {
  moon: [
    {
      title: 'Search fixtures',
      path: 'search-fixtures',
      visibility: 'public',
      markdown: [
        '# Search fixtures',
        '',
        'Read the tenant with `getTenantContext` before a query.',
        '',
        'Fill a workspace with `apply-site`, and preview it first with',
        '`--dry-run` to see what would change.'
      ].join('\n')
    },
    {
      title: 'Members search fixture',
      path: 'members-search-fixture',
      visibility: 'members',
      markdown: [
        '# Members search fixture',
        '',
        'Only a signed-in member reads membersonlyfixture.'
      ].join('\n')
    }
  ],
  star: [
    {
      title: 'Other tenant fixture',
      path: 'other-tenant-fixture',
      visibility: 'public',
      markdown: [
        '# Other tenant fixture',
        '',
        'Belongs to another workspace: othertenantfixture.'
      ].join('\n')
    }
  ]
};
