import { posix } from 'node:path';

import { docsUrl, repoFileUrl } from '../urls';

import { mapOutsideFences } from './fences';

export type LinkContext = {
  /** Repo path of the file being rewritten */
  file: string;
  /** Repo path of a manifest file to its docs path */
  docPathByFile: ReadonlyMap<string, string>;
  exists: (repoPath: string) => boolean;
};

const LINKED_IMAGE = /\[!\[([^\]]*)\]\([^)]*\)\]\(([^)\s]*)(\s+"[^"]*")?\)/g;
const IMAGE = /!\[([^\]]*)\]\([^)]*\)/g;
const LINK = /(?<!!)\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g;
const WHOLE_IMAGE = /^!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)$/;
const EXTERNAL = /^(https?:|mailto:|#)/i;

const mapOutsideInlineCode = (
  text: string,
  fn: (part: string) => string
): string =>
  text
    .split(/(`[^`\n]*`)/)
    .map((part, i) => (i % 2 === 1 ? part : fn(part)))
    .join('');

const isOutsideRepo = (repoPath: string): boolean =>
  posix.isAbsolute(repoPath) || repoPath === '..' || repoPath.startsWith('../');

/** Point relative links at docs pages or the repo; report links that lead nowhere. */
export const rewriteLinks = (
  markdown: string,
  ctx: LinkContext
): { markdown: string; warnings: string[] } => {
  const warnings: string[] = [];

  const resolveTarget = (target: string): string => {
    const hash = target.indexOf('#');
    const path = hash === -1 ? target : target.slice(0, hash);
    const anchor = hash === -1 ? undefined : target.slice(hash + 1);
    if (!path) {
      return target;
    }

    const candidates = [
      posix.normalize(posix.join(posix.dirname(ctx.file), path)),
      posix.normalize(path)
    ];
    for (const candidate of candidates) {
      if (isOutsideRepo(candidate)) {
        continue;
      }
      const docPath = ctx.docPathByFile.get(candidate);
      if (docPath !== undefined) {
        return docsUrl(docPath, anchor);
      }
      if (ctx.exists(candidate)) {
        return repoFileUrl(candidate, anchor);
      }
    }
    warnings.push(`${ctx.file}: link to '${target}' leads nowhere`);
    return target;
  };

  const rewriteParagraph = (paragraph: string): string => {
    if (WHOLE_IMAGE.test(paragraph.trim())) {
      return paragraph;
    }
    return mapOutsideInlineCode(paragraph, (part) =>
      part
        .replace(LINKED_IMAGE, (_m, alt: string, url: string, title = '') =>
          alt ? `[${alt}](${url}${title})` : ''
        )
        .replace(IMAGE, (_m, alt: string) => alt)
        .replace(
          LINK,
          (_m, text: string, target: string, title = '') =>
            `[${text}](${EXTERNAL.test(target) ? target : resolveTarget(target)}${title})`
        )
    );
  };

  const result = mapOutsideFences(markdown, (lines) =>
    lines
      .join('\n')
      .split(/\n(?=[ \t]*\n)/)
      .map(rewriteParagraph)
      .join('\n')
      .split('\n')
  );
  return { markdown: result, warnings };
};
