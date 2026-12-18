// A run of letters, digits and the joiners code identifiers use
const IDENTIFIER_RUN = /[\p{L}\p{N}_.-]+/gu;

// Splits camelCase and acronym boundaries: `getTenant` and `HTTPServer`
const splitCamel = (word: string): string[] =>
  word
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(' ');

/**
 * Code-aware normalisation for search, applied to both the stored text and
 * the query so both sides make the same tokens. Each identifier is emitted
 * whole, then its parts when it has several, then the parts joined.
 */
export function normaliseForSearch(text: string): string {
  const out: string[] = [];

  for (const run of text.match(IDENTIFIER_RUN) ?? []) {
    // `--dry-run` is `dry-run`; a sentence's closing dot is not part of a word
    const trimmed = run.replace(/^[-_.]+|[-_.]+$/g, '');
    if (!trimmed) continue;

    const whole = trimmed.toLowerCase();
    const parts = trimmed
      .split(/[-_.]+/)
      .flatMap(splitCamel)
      .map((part) => part.toLowerCase())
      .filter(Boolean);

    out.push(whole);
    if (parts.length > 1) {
      // Not a spread: a run of over 100,000 parts overflows the call stack
      for (const part of parts) out.push(part);
      const joined = parts.join('');
      if (joined !== whole) out.push(joined);
    }
  }

  return out.join(' ');
}
