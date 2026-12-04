import type { FlyMachine } from './info.logic';

export interface Release {
  version: number;
  status: string;
  image: string;
  createdAt: string;
}

/** A deployed commit; anything else in `GIT_SHA` is not taken */
export const SHA = /^[0-9a-f]{7,40}$/;

const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

/**
 * The releases `flyctl releases --json` prints, newest first. flyctl uses Go
 * field names; the camelCase forms are taken too.
 */
export function parseReleases(raw: unknown): Release[] {
  if (!Array.isArray(raw)) throw new Error('fly releases printed no list');
  const releases: Release[] = [];
  for (const entry of raw as Record<string, unknown>[]) {
    if (!entry || typeof entry !== 'object') continue;
    const version = entry['Version'] ?? entry['version'];
    if (typeof version !== 'number' || !Number.isFinite(version)) continue;
    releases.push({
      version,
      status: text(entry['Status'] ?? entry['status']),
      image: text(entry['ImageRef'] ?? entry['imageRef']),
      createdAt: text(entry['CreatedAt'] ?? entry['createdAt'])
    });
  }
  return releases.sort((a, b) => b.version - a.version);
}

/** A machine's running image as `registry/repository:tag`, '' when unknown */
export function imageOf(machine: FlyMachine): string {
  const ref = machine.imageRef;
  if (!ref?.registry || !ref.repository || !ref.tag) return '';
  return `${ref.registry}/${ref.repository}:${ref.tag}`;
}

const withoutDigest = (image: string): string =>
  image.replace(/@sha256:.*$/, '');

/** Whether two image refs are the same image, ignoring a trailing digest */
export function sameImage(a: string, b: string): boolean {
  return a !== '' && b !== '' && withoutDigest(a) === withoutDigest(b);
}

/**
 * The release the app runs and the one to roll back to. Only complete releases
 * with an image count. A release that only changed secrets shares the image of
 * the one before it, so it is skipped by requiring another image.
 *
 * `rolledBack` is true when the current image is also that of a release older
 * than `previous`: the app already runs a rollback, and another would redeploy
 * the image it rolled back from.
 */
export function pickRollback(
  releases: Release[],
  runningImages: string[]
): {
  current: Release | null;
  previous: Release | null;
  rolledBack: boolean;
} {
  const counted = releases
    .filter((r) => r.status.toLowerCase() === 'complete' && r.image !== '')
    .sort((a, b) => b.version - a.version);
  const current =
    counted.find((r) => runningImages.some((i) => sameImage(i, r.image))) ??
    counted[0] ??
    null;
  const previous = current
    ? (counted.find(
        (r) => r.version < current.version && !sameImage(r.image, current.image)
      ) ?? null)
    : null;
  const rolledBack =
    current !== null &&
    previous !== null &&
    counted.some(
      (r) => r.version < previous.version && sameImage(r.image, current.image)
    );
  return { current, previous, rolledBack };
}

/** The commit a machine runs, from its `GIT_SHA`; null when it is not one */
export function shaOf(machine: FlyMachine): string | null {
  const sha = machine.config?.env?.['GIT_SHA'] ?? '';
  return SHA.test(sha) ? sha : null;
}
