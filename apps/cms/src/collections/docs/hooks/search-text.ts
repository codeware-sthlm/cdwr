import { docSearchText } from '@codeware/shared/util/docs/search';
import type { FieldHook } from 'payload';

/**
 * Fill the doc's search text on every save, so the search index is fresh.
 *
 * An update may carry only some fields, so what it leaves out is read from
 * the stored doc.
 */
export const searchTextHook: FieldHook = ({ data, originalDoc }) => {
  const pick = (key: 'title' | 'markdown' | 'content') =>
    data && key in data ? data[key] : originalDoc?.[key];

  return docSearchText({
    title: pick('title'),
    markdown: pick('markdown'),
    content: pick('content')
  });
};
