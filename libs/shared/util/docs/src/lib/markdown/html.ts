import { mapOutsideFences } from './fences';

const BLOCK_START =
  /^<(p|h[1-6]|div|details|summary|table|picture|center)(\s|>|\/|$)/i;
const BLOCK_END =
  /^<\/(p|h[1-6]|div|details|summary|a|table|picture|center)>\s*$/i;

const dropHtmlBlocks = (lines: string[]): string[] => {
  const out: string[] = [];
  let skipping = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (skipping) {
      if (trimmed === '') {
        skipping = false;
        out.push(line);
      }
    } else if (BLOCK_START.test(trimmed)) {
      skipping = true;
    } else if (!BLOCK_END.test(trimmed)) {
      out.push(line);
    }
  }
  return out;
};

/** Remove comments and HTML blocks, and turn `<br>` into a space; code fences stay. */
export const stripHtml = (body: string): string =>
  mapOutsideFences(body, (lines) =>
    dropHtmlBlocks(
      lines
        .join('\n')
        .replace(/<!--[\s\S]*?-->/g, '')
        .split('\n')
    ).map((line) => line.replace(/<br\s*\/?>/gi, ' '))
  );
