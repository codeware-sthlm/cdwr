import type { PlannedDoc } from '@codeware/shared/util/docs';

const toIso = (date: string | undefined): string | null =>
  date ? new Date(date).toISOString() : null;

/**
 * Last commit date per planned doc path, as UTC ISO strings.
 *
 * A file doc takes its file's date. A generated page has no file of its own, so
 * it takes the newest date of its intro file and its children, which are files
 * listed in `generated.children`. A doc without any date gets null.
 */
export const committedDates = (
  planned: PlannedDoc[],
  fileDates: Record<string, string>
): Map<string, string | null> =>
  new Map(
    planned.map((doc): [string, string | null] => {
      if (doc.file) {
        return [doc.path, toIso(fileDates[doc.file])];
      }
      const files = [
        doc.generated?.intro,
        ...(doc.generated?.children.map((child) => child.file) ?? [])
      ];
      const newest = files
        .flatMap((file) => toIso(file ? fileDates[file] : undefined) ?? [])
        .reduce<string | null>(
          (latest, date) => (latest === null || date > latest ? date : latest),
          null
        );
      return [doc.path, newest];
    })
  );
