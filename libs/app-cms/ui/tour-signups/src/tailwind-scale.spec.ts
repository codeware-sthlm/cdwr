import { scaleSpec } from '@codeware/shared/util/testing/tailwind-scale';

scaleSpec(import.meta.dirname, {
  'lib/tour-fill-bar.stories.tsx': 2,
  'lib/tour-fill-bar.tsx': 3,
  'lib/tour-signup-detail.stories.tsx': 2,
  'lib/tour-signup-detail.tsx': 1,
  'lib/tour-signup-row.stories.tsx': 2
});
