/**
 * The site definitions, behind their own entry point.
 *
 * Kept out of the package's main barrel deliberately: a definition resolves
 * the media beside it with `node:url`, and a `node:` builtin reachable from a
 * barrel that client code imports breaks the browser bundle — which `nx build`
 * does not catch and `nx dev cms` does.
 *
 * Only the seed and the apply scripts import from here, and both are server.
 */
export {
  bundledMediaPath,
  bundledStockMediaPath
} from './lib/bundled-media-path';
export { cdwrIo } from './lib/site-definitions/cdwr-io';
export {
  cdwrIoLegalVars,
  cdwrIoPrivacyMarkdown
} from './lib/site-definitions/cdwr-io-legal';
export { codewareSe } from './lib/site-definitions/codeware-se';
export {
  codewareSeLegalVars,
  codewareSePrivacyMarkdown
} from './lib/site-definitions/codeware-se-legal';
export { ksVininfo } from './lib/site-definitions/ks-vininfo';
export {
  ksVininfoLegalVars,
  ksVininfoPrivacyMarkdown
} from './lib/site-definitions/ks-vininfo-legal';
export { moon } from './lib/site-definitions/moon';
export { star } from './lib/site-definitions/star';
export { tours } from './lib/site-definitions/tours';
export {
  toursLegalVars,
  toursPrivacyMarkdown,
  toursPrivacyMarkdownSv
} from './lib/site-definitions/tours-legal';
