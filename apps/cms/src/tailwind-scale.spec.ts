import { scaleSpec } from '@codeware/shared/util/testing/tailwind-scale';

scaleSpec(import.meta.dirname, {
  'app/(frontend)/maintenance/page.tsx': 1,
  'app/(gate)/site-gate/page.tsx': 1,
  'components/admin/AdminNav.client.tsx': 16,
  'components/admin/HelpDrawer.client.tsx': 5,
  'components/admin/dashboard/AdminDashboard.client.tsx': 2,
  'components/admin/dashboard/HomeTab.client.tsx': 2,
  'components/admin/onboarding/OnboardingTourHost.client.tsx': 1,
  'components/admin/palette/PaletteDialog.client.tsx': 1
});
