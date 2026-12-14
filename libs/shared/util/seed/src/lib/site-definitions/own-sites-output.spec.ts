import type { SiteDefinition } from '../site-definition';

import { cdwrIo } from './cdwr-io';
import { codewareSe } from './codeware-se';

/**
 * What our own sites' definitions produce, pinned in `__output__`.
 *
 * A production site only changes when its definition is applied, so a change
 * to what a definition produces needs a production apply. It can arrive
 * through an import (`SHOWCASE_LISTING` for cdwr.io) as well as an edit to the
 * definition itself. Any such change fails here until the PR updates the file,
 * and `cdwr agent apply-list check` then asks for the apply as a hand-off.
 * Update the files with `nx test shared-util-seed -u`.
 */
const OWN_SITES: Array<[file: string, definition: SiteDefinition]> = [
  ['cdwr-io', cdwrIo],
  ['codeware-se', codewareSe]
];

describe('our own sites output', () => {
  it.each(OWN_SITES)(
    '%s matches its pinned output',
    async (file, definition) => {
      await expect(
        `${JSON.stringify(definition, null, 2)}\n`
      ).toMatchFileSnapshot(`./__output__/${file}.json`);
    }
  );
});
