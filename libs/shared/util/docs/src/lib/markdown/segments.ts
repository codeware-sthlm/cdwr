import { type DocsCodeLanguage, codeLanguageFor } from '../code-language';

import { isFenceClose, matchFenceOpen } from './fences';

export type AlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution';

export type Segment =
  | { kind: 'markdown'; markdown: string }
  | { kind: 'code'; language: DocsCodeLanguage; code: string }
  | { kind: 'mermaid'; code: string }
  | { kind: 'alert'; alert: AlertKind; markdown: string }
  | { kind: 'image'; src: string; alt: string };

const ALERT_START = /^ {0,3}>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i;
const ALERT_KINDS: Record<string, AlertKind> = {
  note: 'note',
  tip: 'tip',
  important: 'important',
  warning: 'warning',
  caution: 'caution'
};

const QUOTE_LINE = /^ {0,3}>/;
const IMAGE_PARAGRAPH = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/;

const cleanAlertLine = (line: string): string =>
  line
    .replace(/^ {0,3}>\s?/, '')
    .replace(/^#+\s+/, '')
    .replace(/^\s*[-*+]\s+/, '')
    .replace(/^\s*\d+[.)]\s+/, '');

/** Split markdown into prose, code, mermaid, alert and standalone image segments. */
export const segmentMarkdown = (body: string): Segment[] => {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const segments: Segment[] = [];
  let mdLines: string[] = [];
  let para: string[] = [];

  const flushMarkdown = () => {
    const markdown = mdLines.join('\n').trim();
    if (markdown) {
      segments.push({ kind: 'markdown', markdown });
    }
    mdLines = [];
  };

  const flushParagraph = () => {
    const image = IMAGE_PARAGRAPH.exec(para.join('\n').trim());
    if (image?.[2] !== undefined) {
      flushMarkdown();
      segments.push({ kind: 'image', src: image[2], alt: image[1] ?? '' });
    } else {
      mdLines.push(...para);
    }
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';

    const fence = matchFenceOpen(line);
    if (fence) {
      flushParagraph();
      flushMarkdown();
      const code: string[] = [];
      i++;
      while (i < lines.length && !isFenceClose(lines[i] ?? '', fence)) {
        code.push(lines[i] ?? '');
        i++;
      }
      const text = code.join('\n');
      const word = fence.info.split(/\s+/)[0]?.toLowerCase();
      segments.push(
        word === 'mermaid'
          ? { kind: 'mermaid', code: text }
          : { kind: 'code', language: codeLanguageFor(fence.info), code: text }
      );
      continue;
    }

    const alert = ALERT_START.exec(line);
    const kind = ALERT_KINDS[alert?.[1]?.toLowerCase() ?? ''];
    if (kind) {
      flushParagraph();
      flushMarkdown();
      const quote: string[] = [];
      while (i + 1 < lines.length && QUOTE_LINE.test(lines[i + 1] ?? '')) {
        i++;
        quote.push(cleanAlertLine(lines[i] ?? ''));
      }
      segments.push({
        kind: 'alert',
        alert: kind,
        markdown: quote.join('\n').trim()
      });
      continue;
    }

    if (line.trim() === '') {
      flushParagraph();
      mdLines.push('');
    } else {
      para.push(line);
    }
  }
  flushParagraph();
  flushMarkdown();
  return segments;
};
