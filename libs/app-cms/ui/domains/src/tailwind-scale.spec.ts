import { scaleSpec } from '@codeware/shared/util/testing/tailwind-scale';

scaleSpec(import.meta.dirname, {
  'lib/dns-record.tsx': 2,
  'lib/domain-status-row.tsx': 1,
  'lib/issued-certificates.tsx': 1
});
