import { scaleSpec } from '@codeware/shared/util/testing/tailwind-scale';

scaleSpec(import.meta.dirname, {
  'lib/collection-card.stories.tsx': 1,
  'lib/collection-card.tsx': 2,
  'lib/doc-row.tsx': 1,
  'lib/getting-started-card.tsx': 3,
  'lib/palette-row.tsx': 1,
  'lib/pending-site-card.tsx': 1,
  'lib/status-widget.tsx': 7,
  'lib/task-card.tsx': 2
});
