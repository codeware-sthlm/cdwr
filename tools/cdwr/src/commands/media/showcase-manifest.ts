/**
 * The shared types and the models worth reaching for (`MODELS`); which one
 * runs is asked at run time.
 *
 * The shots and styles live in `showcase-sets/*.ts`, committed rather than
 * typed at a prompt: a prompt that produced a good image is worth more than
 * the image. Edit a set and rerun with `--set`.
 */

export type ShowcaseShot = {
  /** Becomes the file name, and the key it is uploaded under */
  name: string;
  /** Where it lands, so a reviewer can judge it against its slot */
  usedBy: string;
  prompt: string;
  /** Replicate wants this as a string ratio, not pixels */
  aspectRatio: '16:9' | '3:2' | '4:3' | '1:1';
};

/** A named batch of shots drawn in one tone */
export type ShowcaseSet = {
  /** The set's name, as chosen at the prompt and tagged on the output folder */
  name: string;
  /** Appended to every shot's prompt to keep the batch in one register */
  style: string;
  shots: Array<ShowcaseShot>;
};

/** A Replicate model reference, `owner/name` or `owner/name:version`. */
export type ModelChoice = {
  id: string;
  label: string;
  hint: string;
};

/** Chosen when the wanted model is not in the list below. */
export const CUSTOM_MODEL = 'custom';

/**
 * The models worth reaching for, best first.
 *
 * Chosen at run time rather than edited here, because switching is the loop:
 * try a prompt on the cheap tier, then run it properly. Having to edit a file
 * to do that is what makes people skip the cheap step.
 *
 * Pinning `owner/name:version` makes a rerun reproducible; leaving the version
 * off follows the model's latest, which is convenient while exploring and a
 * liability once a set has been approved.
 */
export const MODELS: Array<ModelChoice> = [
  {
    id: 'google/nano-banana-2',
    label: 'nano-banana-2',
    hint: 'Clearly the best of these on this subject matter'
  },
  {
    id: 'black-forest-labs/flux-schnell',
    label: 'flux-schnell — draft',
    hint: 'Two cents for the whole list. Not worth judging on quality, only on whether a prompt is pointed the right way'
  },
  {
    id: 'black-forest-labs/flux-1.1-pro-ultra',
    label: 'flux-1.1-pro-ultra',
    hint: 'The best flux tier, if a subject suits it better'
  },
  {
    id: CUSTOM_MODEL,
    label: 'something else…',
    hint: 'Type any owner/name or owner/name:version — these models turn over faster than this list does'
  }
];
