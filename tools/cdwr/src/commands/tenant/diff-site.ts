import { defineCommand, readOnly } from '../../cli/command';
import { input } from '../../cli/inputs';
import { resolveDatabaseUrl, withDatabase } from '../../services/database';
import {
  ENVIRONMENTS,
  environmentInput,
  previewAppInput
} from '../../services/environment';
import {
  definitionInput,
  resolveDefinition
} from '../../services/site-definitions';
import { symbols, theme } from '../../ui/theme';

import { applyInPayload } from './apply-site';
import {
  type ApplyReport,
  contentLines,
  driftLines,
  extraMeaning,
  metaLines
} from './apply-site.logic';

/**
 * How a tenant's site stands against a definition.
 *
 * `apply-site` fills gaps and updates only what nobody has edited, which is
 * the right default and leaves a blind spot: content an editor changed drifts
 * away from its definition without anyone being told.
 * This is the read-only half — it writes nothing and offers nothing, it just
 * says what the two have to say about each other.
 *
 * Field-level drift is detected for pages and posts: their SEO meta, a page's
 * header, name and layout blocks, and a post's title and body. Rich text is
 * compared by its words, so an admin save that only reformats is no drift.
 * Everything else — reusable content, forms, tours, site settings, a post's
 * hero image — answers "is it there", not "is it the same".
 */
export default defineCommand<
  {
    environment: ReturnType<typeof environmentInput<typeof ENVIRONMENTS>>;
    previewApp: ReturnType<typeof previewAppInput>;
    tenant: ReturnType<typeof input.string>;
    definition: ReturnType<typeof definitionInput>;
  },
  { report: ApplyReport }
>({
  summary: "How a tenant's site differs from a definition",
  description:
    'Writes nothing. The comparison is made by applying the definition inside a transaction and rolling it back, so it is exact rather than a guess.',
  danger: 'read',
  needs: ['fly', 'infisical'],
  inputs: {
    environment: environmentInput(ENVIRONMENTS),
    previewApp: previewAppInput(),
    tenant: input.string({
      prompt: 'Which tenant?',
      short: 't',
      description: 'The workspace to compare. It must already exist'
    }),
    definition: definitionInput('Compare it against which definition?')
  },

  async plan(ctx, { environment, previewApp, tenant, definition }) {
    const definitionPath = await resolveDefinition(ctx.root, definition);

    const databaseUrl = await resolveDatabaseUrl(environment, previewApp);

    const report = await ctx.ui.task(
      `Comparing '${tenant}' against the definition`,
      () =>
        withDatabase(databaseUrl, (url) =>
          // Always a dry run: this command has no other mode
          applyInPayload(
            ctx.root,
            environment,
            url,
            tenant,
            definitionPath,
            true
          )
        ),
      (r) => `${r.outcomes.length + r.extra.length} document(s) compared`
    );

    return readOnly({ report });
  },

  async apply(ctx, { report }) {
    const missing = report.outcomes.filter(
      ({ action }) => action === 'created'
    );
    // The landing page a fresh apply would rewrite is in the tenant too
    const present = report.outcomes.filter(
      ({ action }) => action !== 'created'
    );
    const { extra } = report;

    const rows = [
      ...missing.map(({ collection, identifier }) => [
        theme.warn('missing'),
        collection,
        identifier,
        'named by the definition, not in the tenant'
      ]),
      // A missing document shows the meta it would get; an existing one how
      // its meta differs
      ...metaLines(report.outcomes).map(({ collection, identifier, text }) => [
        theme.warn('meta'),
        collection,
        identifier,
        text
      ]),
      // What an apply does with each existing page or post that differs:
      // follows the definition when nobody has edited it, else leaves it
      ...driftLines(report.outcomes).map(({ collection, identifier, text }) => [
        theme.warn('apply'),
        collection,
        identifier,
        text
      ]),
      ...contentLines(report.outcomes).map(
        ({ collection, identifier, text }) => [
          theme.warn('content'),
          collection,
          identifier,
          text
        ]
      ),
      ...extra.map((document) => [
        theme.muted('extra'),
        document.collection,
        document.identifier,
        extraMeaning(document)
      ])
    ];

    // A definition can name everything the tenant has and still be refused by
    // an apply, so silence here would be the wrong answer
    if (rows.length === 0 && report.unresolved.length === 0) {
      return {
        summary: `'${report.tenant.slug}' and the definition name the same ${present.length} document(s)`,
        json: report
      };
    }

    if (rows.length) {
      ctx.ui.table(['drift', 'collection', 'document', 'meaning'], rows);
    }

    if (report.unresolved.length) {
      ctx.ui.note(
        [
          `${report.unresolved.length} reference(s) in the definition lead nowhere:`,
          ...report.unresolved.map(
            ({ blockType, field, lookup }) =>
              `  ${blockType}.${field} → '${lookup}'`
          ),
          'An apply would refuse to write while that is true.'
        ].join('\n')
      );
    }

    ctx.ui.note(
      `${symbols.info} An apply creates what is missing and updates what nobody has edited. It still deletes nothing.`
    );

    // Meta alone counts too: it has an `apply` row of its own above
    const differing = report.outcomes.filter(
      ({ content, drift }) => content || drift
    );

    return {
      summary: `${missing.length} missing, ${extra.length} extra, ${present.length} in both${differing.length ? ` (${differing.length} that differ)` : ''}`,
      json: report
    };
  }
});
