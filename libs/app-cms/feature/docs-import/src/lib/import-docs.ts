import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  type DocOutcome,
  type DocsSyncReport,
  type DocsSyncWarning,
  type MediaOutcome,
  type PreparedDoc,
  docPathByFile,
  planDocs,
  prepareDoc,
  prepareGeneratedDoc,
  readManifest
} from '@codeware/shared/util/docs';
import type { Doc } from '@codeware/shared/util/payload-types';
import type { Payload } from 'payload';

import { committedDates } from './committed-dates';
import { type NextDoc, docChanges } from './compare';
import { alertEditorConfig, docsEditorConfig } from './docs-editor-config';
import { segmentsToLexical } from './lexical';

/** Imported docs are for the workspace's members, not the public site. */
export const DOCS_VISIBILITY = 'members' as const;

export type ImportDocsOptions = {
  tenantSlug: string;
  /** Absolute path of the repo checkout */
  root: string;
  /** Manifest path relative to the root */
  manifestFile: string;
  commit: string;
  dryRun: boolean;
  /**
   * Repo path to the file's last commit date (ISO 8601); a file without an
   * entry has no date. Required, since leaving it out would clear every stored date.
   */
  fileDates: Record<string, string>;
};

/** Run a write, and say which file it was for when it fails. */
async function namingFile<T>(
  name: string,
  write: () => Promise<T>
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Import of ${name} failed: ${message}`, { cause: error });
  }
}

/**
 * Import the repo's docs into a tenant's docs collection in one transaction.
 *
 * A dry run, or any conflict with a hand-written doc, rolls everything back.
 */
export async function importDocs(
  payload: Payload,
  options: ImportDocsOptions
): Promise<DocsSyncReport> {
  const { tenantSlug, root, manifestFile, commit, dryRun, fileDates } = options;

  const tenants = await payload.find({
    collection: 'tenants',
    where: { slug: { equals: tenantSlug } },
    depth: 0,
    limit: 1,
    overrideAccess: true
  });
  const tenant = tenants.docs[0];
  if (!tenant) {
    throw new Error(`Tenant '${tenantSlug}' does not exist`);
  }

  const manifest = await readManifest(root, manifestFile);
  const planned = planDocs(manifest);
  const dates = committedDates(planned, fileDates);
  const ctx = {
    docPathByFile: docPathByFile(planned),
    exists: (repoPath: string) => existsSync(join(root, repoPath))
  };

  const warnings: DocsSyncWarning[] = [];
  const preparedByPath = new Map<string, PreparedDoc>();
  // Generated pages list their children by title, so the files come first
  for (const doc of planned) {
    if (doc.file) {
      preparedByPath.set(
        doc.path,
        prepareDoc(doc, await readFile(join(root, doc.file), 'utf8'), ctx)
      );
    }
  }
  const titleByPath = new Map(
    [...preparedByPath.values()].map((doc) => [doc.path, doc.title])
  );
  for (const doc of planned) {
    if (!doc.file) {
      const introFile = doc.generated?.intro;
      preparedByPath.set(
        doc.path,
        prepareGeneratedDoc(
          doc,
          titleByPath,
          introFile
            ? { raw: await readFile(join(root, introFile), 'utf8'), ctx }
            : undefined
        )
      );
    }
  }

  const preparedDocs: PreparedDoc[] = [];
  for (const doc of planned) {
    const prepared = preparedByPath.get(doc.path);
    if (!prepared) {
      throw new Error(`Doc '${doc.path}' was not prepared`);
    }
    warnings.push(
      ...prepared.warnings.map((message) => ({
        file: doc.file ?? doc.generated?.intro ?? doc.path,
        message
      }))
    );
    preparedDocs.push(prepared);
  }

  const transactionID = await payload.db.beginTransaction();

  // A dry run leans on the rollback; without a transaction it would write for real
  if (transactionID === null || transactionID === undefined) {
    throw new Error(
      'The database adapter started no transaction, so a dry run could not be rolled back. Refusing to import.'
    );
  }
  const req = { transactionID };

  try {
    const existingDocs = await payload.find({
      collection: 'docs',
      where: { tenant: { equals: tenant.id } },
      pagination: false,
      depth: 0,
      overrideAccess: true,
      req
    });
    const existingByPath = new Map(
      existingDocs.docs.map((doc) => [doc.path, doc])
    );

    const editorConfig = docsEditorConfig(payload);
    const alertConfig = alertEditorConfig(payload);
    const outcomes: DocOutcome[] = [];
    const media: MediaOutcome[] = [];
    const idByPath = new Map<string, number>();

    // Deleted first, so a path that moved never meets the unique (tenant, path) index
    const planPaths = new Set(preparedDocs.map((doc) => doc.path));
    for (const existing of existingDocs.docs) {
      if (existing.source?.path && !planPaths.has(existing.path)) {
        await payload.delete({
          collection: 'docs',
          id: existing.id,
          overrideAccess: true,
          req
        });
        outcomes.push({
          path: existing.path,
          title: existing.title,
          file: existing.source.path,
          action: 'deleted'
        });
      }
    }

    for (const prepared of preparedDocs) {
      const { path, title, file } = prepared;
      const outcome = { path, title, ...(file ? { file } : {}) };

      const lexical = await segmentsToLexical(
        {
          payload,
          editorConfig,
          alertEditorConfig: alertConfig,
          tenantId: tenant.id,
          root,
          dryRun,
          transactionID,
          media
        },
        prepared
      );
      warnings.push(
        ...lexical.warnings.map((message) => ({
          file: file ?? prepared.intro ?? path,
          message
        }))
      );

      const committedAt = dates.get(path) ?? null;
      const source = {
        path: file ?? `${manifestFile}#${path}`,
        commit,
        committedAt
      };
      const parent = prepared.parentPath
        ? (idByPath.get(prepared.parentPath) ?? null)
        : null;
      const next = {
        title,
        parent,
        order: prepared.order,
        visibility: DOCS_VISIBILITY,
        markdown: prepared.markdown ?? null,
        content: lexical.content,
        // `draft: false` alone saves a draft
        _status: 'published'
      } as const satisfies NextDoc;
      const data = { tenant: tenant.id, path, ...next, source };
      // `committedAt` is stored in `source`, so it names no doc field
      const isDocField = (name: string): name is keyof NextDoc => name in next;

      const existing = existingByPath.get(path);

      if (!existing) {
        const created = await namingFile(file ?? path, () =>
          payload.create({
            collection: 'docs',
            data,
            draft: false,
            overrideAccess: true,
            req
          })
        );
        idByPath.set(path, created.id);
        outcomes.push({ ...outcome, action: 'created' });
        continue;
      }

      idByPath.set(path, existing.id);
      if (!existing.source?.path) {
        outcomes.push({ ...outcome, action: 'conflict' });
        continue;
      }

      const changes = docChanges(existing, next, committedAt);
      if (!changes.length) {
        outcomes.push({ ...outcome, action: 'unchanged' });
        continue;
      }

      await namingFile(file ?? path, () =>
        payload.update({
          collection: 'docs',
          id: existing.id,
          data: {
            ...(Object.fromEntries(
              changes.filter(isDocField).map((name) => [name, next[name]])
            ) as Partial<Doc>),
            source
          },
          draft: false,
          overrideAccess: true,
          req
        })
      );
      outcomes.push({ ...outcome, action: 'updated', changes });
    }

    const keep =
      !dryRun && !outcomes.some((outcome) => outcome.action === 'conflict');
    if (keep) {
      await payload.db.commitTransaction(transactionID);
    } else {
      await payload.db.rollbackTransaction(transactionID);
    }

    return {
      dryRun: !keep,
      tenant: tenantSlug,
      commit,
      outcomes,
      media,
      warnings
    };
  } catch (error) {
    await payload.db.rollbackTransaction(transactionID);
    throw error;
  }
}
