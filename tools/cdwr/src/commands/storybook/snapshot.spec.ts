import type { Context } from '../../cli/context';
import { memoryPrefs } from '../../cli/prefs';
import { resolveInputs } from '../../cli/resolve';
import { fakeUi } from '../../testing/fake-ui';

import command from './snapshot';

const resolveUrl = (
  values: Record<string, string | boolean>,
  interactive = true
) => {
  const ui = fakeUi([], interactive);
  const ctx: Context = {
    root: '/repo',
    env: {},
    prefs: memoryPrefs(),
    ui,
    flags: {
      yes: false,
      dryRun: false,
      json: false,
      nonInteractive: false,
      verbose: false
    },
    command: 'storybook snapshot'
  };
  const { url } = command.inputs;
  return { ui, result: resolveInputs(ctx, { url }, values) };
};

describe('storybook snapshot --url', () => {
  it('is taken when given', async () => {
    await expect(
      resolveUrl({ url: 'http://localhost:6006' }).result
    ).resolves.toEqual({ url: 'http://localhost:6006' });
  });

  it('is never asked when left out', async () => {
    const { ui, result } = resolveUrl({});

    await expect(result).resolves.toEqual({ url: undefined });
    expect(ui.asked).toEqual([]);
  });

  it('is left out without a terminal, rather than refused as missing', async () => {
    await expect(resolveUrl({}, false).result).resolves.toEqual({
      url: undefined
    });
  });
});
