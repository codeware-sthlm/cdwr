const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;

export type FenceOpen = { char: string; length: number; info: string };

/** Parse an opening code fence line, or undefined when the line is not one. */
export const matchFenceOpen = (line: string): FenceOpen | undefined => {
  const match = FENCE_OPEN.exec(line);
  const marker = match?.[1];
  const info = match?.[2]?.trim() ?? '';
  if (!marker || (marker.startsWith('`') && info.includes('`'))) {
    return undefined;
  }
  return { char: marker[0] ?? '`', length: marker.length, info };
};

export const isFenceClose = (line: string, open: FenceOpen): boolean => {
  const match = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  const marker = match?.[1];
  return (
    marker !== undefined &&
    marker.startsWith(open.char) &&
    marker.length >= open.length
  );
};

/** Apply `fn` to each run of lines outside code fences; fences pass through. */
export const mapOutsideFences = (
  body: string,
  fn: (lines: string[]) => string[]
): string => {
  const out: string[] = [];
  let run: string[] = [];
  let open: FenceOpen | undefined;

  const flush = () => {
    if (run.length > 0) {
      out.push(...fn(run));
    }
    run = [];
  };

  for (const line of body.split('\n')) {
    if (open) {
      out.push(line);
      if (isFenceClose(line, open)) {
        open = undefined;
      }
      continue;
    }
    const fence = matchFenceOpen(line);
    if (fence) {
      flush();
      out.push(line);
      open = fence;
    } else {
      run.push(line);
    }
  }
  flush();
  return out.join('\n');
};
