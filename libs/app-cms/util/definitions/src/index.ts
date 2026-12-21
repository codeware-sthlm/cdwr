export { adminGroups } from './lib/admin-groups';
export {
  codeLanguages,
  languageMap,
  monacoLanguages,
  type CodeLanguage,
  type MonacoLanguage
} from './lib/code-languages';
export { DOC_MEDIA_PREFIX } from './lib/doc-media';
export { type FaqTopic, FAQ_TOPICS, isFaqTopic } from './lib/faq-topics';
export {
  type GlobalCollectionSlug,
  globalCollectionSlugs,
  isGlobalCollectionSlug
} from './lib/global-collections';
export {
  type ManagedCollectionSlug,
  appliedAtField,
  managedByField,
  managedCollectionSlugs
} from './lib/managed-by';
export { type MimeTypeSlug, getMimeTypes } from './lib/mime-types';
export {
  type PlatformCollectionSlug,
  type SystemCollectionSlug,
  isPlatformCollectionSlug,
  platformCollectionSlugs,
  systemCollectionSlugs
} from './lib/platform-collections';
export {
  type TenantCollectionSlug,
  isTenantCollectionSlug,
  tenantCollectionSlugs
} from './lib/tenant-collections';
export {
  type StarterPage,
  type StarterPurpose,
  STARTER_PAGES,
  STARTER_PURPOSES
} from './lib/starter-choices';
export { stampUpdatedBy, updatedByField } from './lib/updated-by';
export {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH
} from './lib/password-policy';
