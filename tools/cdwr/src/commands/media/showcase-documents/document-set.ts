/** A document a showcase ships as a file, written as text and rendered to PDF */
export type ShowcaseDocument = {
  /** Its name in the bundled media folder, which the showcase's media list names */
  filename: string;
  /** The media tag of the file area it belongs to */
  tag: string;
  title: string;
  /** One line under the title: who wrote it, or what state it is in */
  subtitle: string;
  /**
   * A small subset of markdown: `## ` headings, `- ` list items, `| a | b |`
   * table rows (the first row is the header), and paragraphs split by a
   * blank line. Nothing inline.
   */
  body: string;
};

export type DocumentSet = {
  name: string;
  /** The line at the top of every page: whose document it is */
  header: string;
  documents: ReadonlyArray<ShowcaseDocument>;
};
