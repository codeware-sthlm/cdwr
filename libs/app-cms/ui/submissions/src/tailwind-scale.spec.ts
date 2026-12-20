import { scaleSpec } from '@codeware/shared/util/testing/tailwind-scale';

scaleSpec(import.meta.dirname, {
  'lib/submission-detail.stories.tsx': 4,
  'lib/submission-detail.tsx': 1,
  'lib/submission-row.stories.tsx': 1,
  'lib/submission-row.tsx': 1
});
