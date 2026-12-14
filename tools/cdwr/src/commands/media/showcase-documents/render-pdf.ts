/**
 * Renders a showcase document to a text PDF with no dependency and no browser.
 *
 * It uses the standard Helvetica fonts, which every PDF reader carries, in
 * WinAnsi encoding, so Swedish letters need no embedded font. Nothing in the
 * file depends on the time it was written, so a rerun over unchanged text
 * writes the same bytes and the diff shows only documents that changed.
 */

export type Block =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: Array<string> }
  | { kind: 'table'; rows: Array<Array<string>> };

const cellsOf = (line: string): Array<string> =>
  line
    .slice(1, -1)
    .split('|')
    .map((cell) => cell.trim());

const isSeparatorRow = (cells: Array<string>): boolean =>
  cells.every((cell) => /^:?-+:?$/.test(cell));

/** The markdown subset `ShowcaseDocument.body` is written in */
export const parseBody = (body: string): Array<Block> => {
  const blocks: Array<Block> = [];
  let paragraph: Array<string> = [];
  let joinable = false;

  const flush = () => {
    if (paragraph.length) {
      blocks.push({ kind: 'paragraph', text: paragraph.join(' ') });
      paragraph = [];
    }
  };

  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      // A blank line ends a list or a table too, so the next one stands apart
      joinable = false;
      continue;
    }
    if (line.startsWith('## ')) {
      flush();
      blocks.push({ kind: 'heading', text: line.slice(3).trim() });
      continue;
    }
    if (line.startsWith('- ')) {
      flush();
      const last = blocks.at(-1);
      const item = line.slice(2).trim();
      if (joinable && last?.kind === 'list') last.items.push(item);
      else blocks.push({ kind: 'list', items: [item] });
      joinable = true;
      continue;
    }
    if (line.length > 1 && line.startsWith('|') && line.endsWith('|')) {
      flush();
      const cells = cellsOf(line);
      if (isSeparatorRow(cells)) continue;
      const last = blocks.at(-1);
      if (joinable && last?.kind === 'table') last.rows.push(cells);
      else blocks.push({ kind: 'table', rows: [cells] });
      joinable = true;
      continue;
    }
    paragraph.push(line);
  }
  flush();

  return blocks;
};

// Helvetica's advance widths for ' ' through '~', in thousandths of the size
// prettier-ignore
const HELVETICA_ASCII = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584
];

const HELVETICA_OTHER: Record<string, number> = {
  ' ': 278,
  '–': 556,
  '—': 1000,
  '‘': 222,
  '’': 222,
  '“': 333,
  '”': 333,
  '•': 350,
  '…': 1000,
  '€': 556,
  '§': 556,
  '°': 400,
  '×': 584,
  '«': 556,
  '»': 556,
  '½': 834,
  æ: 889,
  Æ: 1000,
  ø: 611,
  Ø: 778,
  ß: 611
};

// Helvetica-Bold runs about a tenth wider; wrapping on the high side only
// leaves a line a little short
const BOLD = 1.1;

const charWidth = (char: string): number => {
  const code = char.charCodeAt(0);
  if (code >= 32 && code <= 126) return HELVETICA_ASCII[code - 32] ?? 1000;
  const known = HELVETICA_OTHER[char];
  if (known !== undefined) return known;
  // An accented letter is as wide as the letter under it
  const base = char.normalize('NFD').replace(/\p{M}/gu, '');
  return base.length === 1 && base !== char ? charWidth(base) : 1000;
};

export const textWidth = (text: string, size: number, bold = false): number =>
  ([...text].reduce((sum, char) => sum + charWidth(char), 0) *
    size *
    (bold ? BOLD : 1)) /
  1000;

// The WinAnsi bytes outside Latin-1, which is where the rest of it sits
const WIN_ANSI: Record<string, number> = {
  '€': 0x80,
  '‚': 0x82,
  '„': 0x84,
  '…': 0x85,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97
};

/** The bytes of `text` in WinAnsi; throws on a character it doesn't have */
export const encodeWinAnsi = (text: string): Array<number> =>
  [...text].map((char) => {
    const code = char.charCodeAt(0);
    if ((code >= 32 && code <= 126) || (code >= 0xa0 && code <= 0xff)) {
      return code;
    }
    const mapped = WIN_ANSI[char];
    if (mapped === undefined) {
      throw new Error(
        `'${char}' (U+${code.toString(16).toUpperCase().padStart(4, '0')}) has no WinAnsi byte, so the standard fonts can't show it`
      );
    }
    return mapped;
  });

/** A PDF string literal, ASCII only: bytes past `~` as octal escapes */
const pdfString = (text: string): string =>
  `(${encodeWinAnsi(text)
    .map((byte) => {
      if (byte === 0x5c) return '\\\\';
      if (byte === 0x28) return '\\(';
      if (byte === 0x29) return '\\)';
      if (byte > 126) return `\\${byte.toString(8).padStart(3, '0')}`;
      return String.fromCharCode(byte);
    })
    .join('')})`;

/**
 * A string outside the content, such as the title in the document
 * properties: UTF-16 in hex, since those strings don't use WinAnsi
 */
const infoString = (text: string): string =>
  `<FEFF${[...text]
    .map((char) =>
      char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')
    )
    .join('')}>`;

const num = (n: number): string => Number(n.toFixed(2)).toString();

/** Greedy word wrap; a word wider than the line stands on a line of its own */
export const wrap = (
  text: string,
  size: number,
  width: number,
  bold = false
): Array<string> => {
  const lines: Array<string> = [];
  let line = '';
  // Plain spaces only, so a non-breaking one keeps an amount on one line
  for (const word of text.split(/[ \t\n]+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, size, bold) > width) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
};

// A4 in points
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const LEFT = 64;
const WIDTH = PAGE_W - 2 * LEFT;
const TOP = PAGE_H - 84;
const BOTTOM = 72;

const BODY = 10.5;
const LEADING = 15;
const GREY = '0.42 g';
const BLACK = '0 g';

const NUMERIC = /^[-–]?\s*\d[\d\s.,]*(\s?(kr|%))?$/;

type Page = Array<string>;

/** Lays the blocks out on pages and returns each page's drawing operators */
const layout = (
  header: string,
  title: string,
  subtitle: string,
  blocks: ReadonlyArray<Block>
): Array<Page> => {
  const pages: Array<Page> = [[]];
  let y = TOP;
  let page = pages[0] as Page;

  const newPage = () => {
    page = [];
    pages.push(page);
    y = TOP;
  };
  /** Room for `height` more points, else a new page */
  const ensure = (height: number) => {
    if (y - height < BOTTOM) newPage();
  };
  const text = (
    value: string,
    x: number,
    at: number,
    size: number,
    options: { bold?: boolean; color?: string } = {}
  ) => {
    page.push(
      `${options.color ?? BLACK} BT /${options.bold ? 'F2' : 'F1'} ${num(size)} Tf 1 0 0 1 ${num(x)} ${num(at)} Tm ${pdfString(value)} Tj ET`
    );
  };
  const rule = (at: number, from: number, to: number, grey: number) => {
    page.push(
      `${num(grey)} G 0.5 w ${num(from)} ${num(at)} m ${num(to)} ${num(at)} l S`
    );
  };

  for (const line of wrap(title, 20, WIDTH, true)) {
    y -= 22;
    text(line, LEFT, y, 20, { bold: true });
  }
  for (const line of wrap(subtitle, BODY, WIDTH)) {
    y -= LEADING + 2;
    text(line, LEFT, y, BODY, { color: GREY });
  }
  y -= 14;
  rule(y, LEFT, LEFT + WIDTH, 0.75);
  y -= 8;

  const lines = (value: string, x: number, width: number) => {
    for (const line of wrap(value, BODY, width)) {
      ensure(LEADING);
      y -= LEADING;
      text(line, x, y, BODY);
    }
  };

  const table = (rows: ReadonlyArray<ReadonlyArray<string>>) => {
    const [head, ...body] = rows;
    if (!head) return;
    const columns = Math.max(...rows.map((row) => row.length));
    const natural = Array.from({ length: columns }, (_, c) =>
      Math.max(
        ...rows.map((row, r) => textWidth(row[c] ?? '', BODY, r === 0) + 14)
      )
    );
    const total = natural.reduce((a, b) => a + b, 0);
    if (total > WIDTH) {
      throw new Error(
        `A table in "${title}" is ${Math.ceil(total)} pt wide, more than the ${Math.floor(WIDTH)} pt a line has: shorten its cells`
      );
    }
    // Spread the slack over the columns, so the table spans the line
    const widths = natural.map((w) => w + ((WIDTH - total) * w) / total);
    // A column of figures is right-aligned, its header with it
    const numeric = widths.map(
      (_, c) =>
        body.length > 0 && body.every((cells) => NUMERIC.test(cells[c] ?? ''))
    );
    const row = (cells: ReadonlyArray<string>, bold: boolean) => {
      y -= 18;
      let x = LEFT;
      widths.forEach((w, c) => {
        const cell = cells[c] ?? '';
        const right = c > 0 && numeric[c] === true;
        const at = right ? x + w - 6 - textWidth(cell, BODY, bold) : x + 6;
        text(cell, at, y + 5, BODY, { bold });
        x += w;
      });
      rule(y, LEFT, LEFT + WIDTH, bold ? 0.3 : 0.85);
    };

    ensure(18 * 2);
    row(head, true);
    for (const cells of body) {
      if (y - 18 < BOTTOM) {
        newPage();
        // The header again, so a page of figures says what they are
        row(head, true);
      }
      row(cells, false);
    }
  };

  for (const block of blocks) {
    switch (block.kind) {
      case 'heading': {
        // Never a heading alone at the foot of a page
        ensure(30 + 3 * LEADING);
        y -= y === TOP ? 16 : 26;
        for (const line of wrap(block.text, 12.5, WIDTH, true)) {
          text(line, LEFT, y, 12.5, { bold: true });
          y -= 17;
        }
        y += 17 - 2;
        break;
      }
      case 'paragraph': {
        lines(block.text, LEFT, WIDTH);
        y -= 7;
        break;
      }
      case 'list': {
        for (const item of block.items) {
          ensure(LEADING);
          text('•', LEFT + 2, y - LEADING, BODY);
          lines(item, LEFT + 16, WIDTH - 16);
          y -= 3;
        }
        y -= 5;
        break;
      }
      case 'table': {
        table(block.rows);
        y -= 9;
        break;
      }
    }
  }

  // The header and the page count, once the count is known
  pages.forEach((ops, i) => {
    ops.unshift(
      `${GREY} BT /F1 8.5 Tf 1 0 0 1 ${LEFT} ${num(PAGE_H - 44)} Tm ${pdfString(header)} Tj ET`
    );
    const count = `Sida ${i + 1} av ${pages.length}`;
    ops.push(
      `${GREY} BT /F1 8.5 Tf 1 0 0 1 ${num(LEFT + WIDTH - textWidth(count, 8.5))} 40 Tm ${pdfString(count)} Tj ET`
    );
  });

  return pages;
};

/** The finished file: one content stream per page, uncompressed */
export const renderPdf = (input: {
  header: string;
  title: string;
  subtitle: string;
  body: string;
}): Buffer => {
  const pages = layout(
    input.header,
    input.title,
    input.subtitle,
    parseBody(input.body)
  );

  // Objects 1–5 are fixed; each page then takes a page and a content object
  const pageIds = pages.map((_, i) => 6 + 2 * i);
  const objects: Array<string> = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Title ${infoString(input.title)} /Author ${infoString(input.header)} >>`
  ];
  pages.forEach((ops, i) => {
    const stream = ops.join('\n');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${(pageIds[i] ?? 0) + 1} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
    );
  });

  // Every character below is ASCII, so a string length is a byte offset
  let out = '%PDF-1.4\n';
  const offsets: Array<number> = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  return Buffer.from(out, 'ascii');
};
