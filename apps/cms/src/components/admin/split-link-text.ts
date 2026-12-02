/**
 * Split a translated sentence around its `<0>…</0>` part, the text that
 * becomes a link.
 *
 * @returns The text before, inside and after the tag, or `undefined` when the
 * sentence has no such part.
 */
export function splitLinkText(
  text: string
): { before: string; link: string; after: string } | undefined {
  const match = /^(.*)<0>(.*)<\/0>(.*)$/s.exec(text);
  if (!match) {
    return undefined;
  }
  const [, before, link, after] = match;
  return { before, link, after };
}
