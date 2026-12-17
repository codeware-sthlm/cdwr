export { applyPlatformDefinition } from './lib/apply-platform-definition';
export { applyPlatformFaq } from './lib/apply-platform-faq';
export type {
  ApplyPlatformOptions,
  PlatformApplyReport
} from './lib/apply-platform-definition';
export {
  applySiteDefinition,
  workspaceLocale
} from './lib/apply-site-definition';
export { ensureMedia, findMediaId } from './lib/local-api/ensure-media';
export type { MediaData } from './lib/local-api/ensure-media';
export type { ExtraDocument } from './lib/find-extra-documents';
export type {
  ApplyOptions,
  ApplyOutcome,
  ApplyReport
} from './lib/apply-site-definition';
export {
  describeShowcaseReset,
  resetShowcase,
  resetShowcaseAlone,
  resetShowcases,
  showcasesResetSince
} from './lib/reset-showcase';
export type {
  ShowcaseResetOptions,
  ShowcaseResetResult
} from './lib/reset-showcase';
export { seed } from './lib/seed';
export { SHOWCASES, showcaseFor } from './lib/showcases';
export type { Showcase, ShowcaseSlug } from './lib/showcases';
export type { SeedEnvironment } from './lib/seed';
export { buildStarterDefinition } from './lib/starters/build-starter-definition';
export {
  STARTER_LOCALES,
  STARTER_PAGES,
  STARTER_PURPOSES
} from './lib/starters/starter-types';
export type {
  StarterAnswers,
  StarterLocale,
  StarterPage,
  StarterPrivacyFacts,
  StarterPurpose
} from './lib/starters/starter-types';
