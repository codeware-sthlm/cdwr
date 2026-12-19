const HTML_TAG = new RegExp(
  `</?(?:${[
    'br',
    'hr',
    'div',
    'span',
    'p',
    'a',
    'img',
    'details',
    'summary',
    'sup',
    'sub',
    'kbd',
    'em',
    'strong',
    'picture',
    'source'
  ].join('|')})(?:\\s[^>\\n]*)?/?>`,
  'gi'
);

/**
 * A search snippet as plain text on one line.
 *
 * The snippet is a cut of a doc's markdown with `<<` and `>>` around the hit,
 * so the cut may begin or end inside a construct. Syntax is dropped and the
 * words it wraps are kept: link and image text, code, table cells.
 */
export function plainSnippet(snippet: string): string {
  return (
    snippet
      .replace(/<<|>>/g, '')
      // GitHub alert markers: `> [!NOTE]`
      .replace(/\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gi, ' ')
      // Inline links and images keep their text, reference links likewise
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
      // Known html tags only: a generic or a component tag is text to a reader
      .replace(HTML_TAG, ' ')
      // Table delimiter rows and horizontal rules carry no words
      .replace(/^[ \t|:-]*-{3,}[ \t|:-]*$/gm, ' ')
      .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
      .replace(/^[ \t]*(?:>[ \t]*)+/gm, '')
      .replace(/^[ \t]*(?:[-+]|\d+\.)[ \t]+/gm, '')
      .replace(/~~/g, ' ')
      // `_` stays: it joins identifiers such as `get_tenant_context`
      .replace(/[*`|[\]]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}
