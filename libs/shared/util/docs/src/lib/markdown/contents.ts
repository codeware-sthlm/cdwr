import { mapOutsideFences } from './fences';

const CONTENTS_HEADING =
  /^#{1,6}\s+(contents|table of contents)\s*<!--\s*omit (?:in|from) toc\s*-->\s*$/i;
const LIST_ITEM = /^\s*(?:[-*+]|\d+\.)\s/;
const CONTINUATION = /^\s+\S/;

/**
 * Drop a hand-written contents list: its marked heading and the list below it.
 * The page builds its own table of contents.
 */
export const dropContentsLists = (body: string): string =>
  mapOutsideFences(body, (lines) => {
    const out: string[] = [];
    let dropping = false;
    // After a blank line only another list item continues the list
    let afterBlank = false;
    for (const line of lines) {
      if (CONTENTS_HEADING.test(line)) {
        dropping = true;
        afterBlank = false;
      } else if (dropping && line.trim() === '') {
        afterBlank = true;
      } else if (
        dropping &&
        (LIST_ITEM.test(line) || (!afterBlank && CONTINUATION.test(line)))
      ) {
        afterBlank = false;
      } else {
        dropping = false;
        out.push(line);
      }
    }
    return out;
  });
