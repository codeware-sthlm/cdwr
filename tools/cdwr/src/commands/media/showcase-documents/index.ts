import { association } from './association';
import type { DocumentSet } from './document-set';

/** Every set the command can render; a new set has to be listed here */
export const DOCUMENT_SET_NAMES = ['association'] as const;

export type DocumentSetName = (typeof DOCUMENT_SET_NAMES)[number];

export const DOCUMENT_SETS: Record<DocumentSetName, DocumentSet> = {
  association
};
