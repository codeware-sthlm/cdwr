const unquote = (value: string): string =>
  value.replace(/^(["'])(.*)\1$/, '$2');

/** Split a leading `---` block into simple key/value pairs and the body. */
export const splitFrontmatter = (
  markdown: string
): { frontmatter: Record<string, string> | undefined; body: string } => {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  if (lines[0]?.trimEnd() !== '---') {
    return { frontmatter: undefined, body: lines.join('\n') };
  }
  const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === '---');
  if (end === -1) {
    return { frontmatter: undefined, body: lines.join('\n') };
  }

  const frontmatter: Record<string, string> = {};
  for (const line of lines.slice(1, end)) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim());
    if (match?.[1]) {
      frontmatter[match[1]] = unquote((match[2] ?? '').trim());
    }
  }
  return { frontmatter, body: lines.slice(end + 1).join('\n') };
};
