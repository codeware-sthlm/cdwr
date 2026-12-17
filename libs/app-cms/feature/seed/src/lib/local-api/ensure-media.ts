import { existsSync } from 'fs';

import { getId } from '@codeware/app-cms/util/misc';
import type { Media } from '@codeware/shared/util/payload-types';
import { withoutExtension } from '@codeware/shared/util/seed';
import { fetchFileByURL } from '@codeware/shared/util/ui';
import type { File, Payload, TypedLocale } from 'payload';

export type MediaData = Pick<Media, 'alt' | 'external' | 'tags' | 'tenant'> & {
  filename: string;
  filePath: string;
};

/**
 * Find the media file seeded with the given filename and tenant.
 *
 * File names should be unique by design, so the match ignores the extension.
 *
 * @returns The id of the media file, or undefined when none exists
 */
export async function findMediaId(
  payload: Payload,
  data: Pick<MediaData, 'filename' | 'tenant'>,
  transactionID: string | number | undefined
): Promise<number | undefined> {
  const { filename, tenant } = data;
  const media = await payload.find({
    collection: 'media',
    where: {
      and: [
        { filename: { contains: withoutExtension(filename) } },
        tenant ? { tenant: { in: [getId(tenant)] } } : {}
      ]
    },
    depth: 0,
    limit: 1,
    req: { transactionID }
  });
  return media.totalDocs ? media.docs[0].id : undefined;
}

/**
 * Ensure that a media file exists with the given filename from the file path.
 *
 * It's assumed that seeded file names are not reused across file types.
 * Otherwise images could be seeded multiple times and thus create duplicates.
 *
 * @param payload - Payload instance
 * @param data - Media data
 * @param options - Seed options
 * @returns The created media file or the id if the media file exists
 */
export async function ensureMedia(
  payload: Payload,
  data: MediaData,
  options: {
    locale: TypedLocale;
    transactionID: string | number | undefined;
    /** Written on create only; an existing document is never claimed */
    managedBy?: string;
  }
): Promise<Media | number> {
  const { locale, transactionID, managedBy } = options;
  const { alt, external, filename, filePath, tags, tenant } = data;

  // Check if the media file exists with the given filename and tenant, before
  // touching the file at all — a delta seed should not fetch or read what it
  // is about to throw away
  const existingId = await findMediaId(
    payload,
    { filename, tenant },
    transactionID
  );
  if (existingId !== undefined) {
    return existingId;
  }

  // No media file found, resolve and upload it

  let remoteFile: File | undefined = undefined;
  let localFile: string | undefined = undefined;

  // Remote files are uploaded as buffers and local files are absolute filesystem paths
  if (filePath.match(/^http/)) {
    const file = await fetchFileByURL(filePath, 'nullOnError');
    if (file) {
      remoteFile = {
        name: file.name,
        data: Buffer.from(await file.arrayBuffer()),
        mimetype: file.type,
        size: file.size
      };
    }
  } else {
    localFile = filePath;
    if (!existsSync(/*turbopackIgnore: true*/ localFile)) {
      throw new Error(`Media file does not exist: ${localFile}`);
    }
  }

  if (!remoteFile && !localFile) {
    throw new Error(`Media file could not be resolved: ${filePath}`);
  }

  const mediaFile = await payload.create({
    collection: 'media',
    data: {
      ...(managedBy ? { managedBy } : {}),
      alt,
      external,
      filename,
      tags,
      tenant
    },
    file: remoteFile,
    filePath: localFile,
    locale,
    req: { transactionID }
  });

  return mediaFile;
}
