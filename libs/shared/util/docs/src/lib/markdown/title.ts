import { type FenceOpen, isFenceClose, matchFenceOpen } from './fences';

/** Take the first `# ` heading outside fences as the title and drop it. */
export const extractTitle = (
  body: string
): { title: string | undefined; body: string } => {
  const lines = body.split('\n');
  let open: FenceOpen | undefined;

  for (const [i, line] of lines.entries()) {
    if (open) {
      if (isFenceClose(line, open)) {
        open = undefined;
      }
      continue;
    }
    open = matchFenceOpen(line);
    if (open) {
      continue;
    }
    const match = /^# (.+)$/.exec(line);
    if (match?.[1]) {
      const rest = [...lines];
      rest.splice(i, lines[i + 1]?.trim() === '' ? 2 : 1);
      return { title: match[1].trim(), body: rest.join('\n') };
    }
  }
  return { title: undefined, body };
};
