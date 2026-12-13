import type { ShowcaseSet } from '../showcase-manifest';

import { association } from './association';
import { blog } from './blog';
import { cdwrIo } from './cdwr-io';
import { salon } from './salon';
import { tours } from './tours';

/** Every set the command can draw; a new set has to be listed here */
export const SET_NAMES = [
  'cdwr-io',
  'tours',
  'salon',
  'blog',
  'association'
] as const;

export type SetName = (typeof SET_NAMES)[number];

export const SETS: Record<SetName, ShowcaseSet> = {
  'cdwr-io': cdwrIo,
  tours,
  salon,
  blog,
  association
};
