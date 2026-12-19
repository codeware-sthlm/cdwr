import { mapOutsideFences } from './fences';

const BLOCK_START =
  /^<(p|h[1-6]|div|details|summary|table|picture|center)(\s|>|\/|$)/i;
const BLOCK_END =
  /^<\/(p|h[1-6]|div|details|summary|a|table|picture|center)>\s*$/i;

// Blocks that hold text worth keeping: paragraphs, headings and centered text
const TEXT_BLOCK = /^<(p|h([1-6])|center)(?:\s|>|\/|$)/i;

// `&lt;`, `&gt;` and `&amp;` stay encoded, since decoded text can read as markup
const ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&quot;': '"',
  '&#39;': "'"
};

const TAG = /<\/?[a-zA-Z][^>]*>/g;
const ANCHOR = /<a\s[^>]*?href=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi;

/** Repeat until stable, since removing one tag can join the pieces of another. */
const stripTags = (text: string): string => {
  let previous: string;
  let current = text;
  do {
    previous = current;
    current = previous.replace(TAG, '');
  } while (current !== previous);
  return current;
};

/** An anchor with text becomes a markdown link; one without (a badge) is dropped. */
const anchorToLink = (html: string): string =>
  html.replace(ANCHOR, (_match, _quote, href: string, inner: string) => {
    const text = stripTags(inner).replace(/\s+/g, ' ').trim();
    return text ? `[${text}](${href})` : '';
  });

/** The text of an HTML block: links kept, other tags removed, `<br>` as a space, entities decoded. */
const blockText = (html: string): string =>
  stripTags(anchorToLink(html.replace(/<br\s*\/?>/gi, ' ')))
    .replace(/&(?:nbsp|quot|#39);/g, (entity) => ENTITIES[entity])
    .replace(/\s+/g, ' ')
    .trim();

/** A heading block becomes a markdown heading, any other a paragraph line; no text drops it. */
const keepBlockText = (block: string[]): string[] => {
  const text = blockText(block.join(' '));
  if (!text) {
    return [];
  }
  const level = TEXT_BLOCK.exec(block[0].trim())?.[2];
  return [level ? `${'#'.repeat(Number(level))} ${text}` : text];
};

const dropHtmlBlocks = (lines: string[]): string[] => {
  const out: string[] = [];
  let block: string[] | undefined;
  let keepText = false;
  // Closing tag of the block being read
  let closing: RegExp | undefined;
  // A text block ended at its closing tag: keep what follows apart from it
  let separate = false;
  const push = (line: string) => {
    if (separate && line.trim() !== '') {
      out.push('');
    }
    separate = false;
    out.push(line);
  };
  const flush = (closed = false) => {
    if (block && keepText) {
      const kept = keepBlockText(block);
      kept.forEach(push);
      separate = closed && kept.length > 0;
    }
    block = undefined;
  };
  const endsBlock = (trimmed: string) => closing?.test(trimmed) ?? false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (block) {
      if (trimmed === '') {
        flush();
        push(line);
      } else {
        block.push(trimmed);
        if (endsBlock(trimmed)) {
          flush(true);
        }
      }
    } else if (BLOCK_START.test(trimmed)) {
      block = [trimmed];
      const tag = BLOCK_START.exec(trimmed)?.[1];
      keepText = TEXT_BLOCK.test(trimmed);
      closing = tag ? new RegExp(`</${tag}>\\s*$`, 'i') : undefined;
      if (endsBlock(trimmed)) {
        flush(true);
      }
    } else if (!BLOCK_END.test(trimmed)) {
      push(line);
    }
  }
  flush();
  return out;
};

// A whole comment, or a lone opener left by removing a nested one
const COMMENT = /<!--[\s\S]*?-->|<!--/g;

/** Repeat until stable, since removing one comment can join the pieces of another. */
const stripComments = (text: string): string => {
  let previous: string;
  let current = text;
  do {
    previous = current;
    current = previous.replace(COMMENT, '');
  } while (current !== previous);
  return current;
};

/** Remove comments and HTML blocks, and turn `<br>` into a space; code fences stay. */
export const stripHtml = (body: string): string =>
  mapOutsideFences(body, (lines) =>
    dropHtmlBlocks(stripComments(lines.join('\n')).split('\n')).map((line) =>
      line.replace(/<br\s*\/?>/gi, ' ')
    )
  );
