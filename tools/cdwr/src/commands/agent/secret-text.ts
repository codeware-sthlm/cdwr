export const SECRET_PATTERNS = [
  // A JWT: eyJ, then two more dot-separated base64url parts
  /eyJ[\w-]*\.[\w-]+\.[\w-]+/,
  // An sk-/sk_ key
  /\bsk[-_][\w-]{8,}/,
  // GitHub, Slack, AWS and Supabase tokens by their prefixes
  /\b(gh[pousr]_|github_pat_)\w{20,}/,
  /\bxox[abprs]-[\w-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(sbp_|sb_secret_)\w{20,}/,
  /-----BEGIN/
];

/** A run of 40 or more base64 or hex characters holding a digit; a bare path or word has none */
export const longRun = (text: string): boolean =>
  (text.match(/[A-Za-z0-9+/]{40,}/g) ?? []).some((run) => /\d/.test(run));

export const looksSecret = (text: string): boolean =>
  SECRET_PATTERNS.some((pattern) => pattern.test(text)) || longRun(text);

/** The path of the first string in the value that looks like a secret, or null */
export const findSecret = (
  value: unknown,
  path: string[] = []
): string | null => {
  if (typeof value === 'string')
    return looksSecret(value) ? path.join('.') : null;
  if (typeof value !== 'object' || value === null) return null;
  for (const [key, child] of Object.entries(value)) {
    const found = findSecret(child, [...path, key]);
    if (found !== null) return found;
  }
  return null;
};
