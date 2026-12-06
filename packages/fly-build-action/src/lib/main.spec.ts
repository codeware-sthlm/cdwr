import * as core from '@actions/core';

import * as flyBuild from './fly-build';
import * as main from './main';

vi.mock('@homebridge/node-pty-prebuilt-multiarch', () => ({
  spawn: vi.fn()
}));
vi.mock('@actions/core');
vi.mock('./fly-build');

/** A long flyctl log whose own Error line comes last */
const flyError =
  'Error: failed to fetch an image or build from source: error building: exit code 1';
const buildLog = [
  'Command failed: flyctl deploy --build-only',
  ...Array.from({ length: 200 }, (_, i) => `#5 extracting layer ${i}`),
  flyError
].join('\n');

describe('main', () => {
  const flyBuildMock = vi.spyOn(flyBuild, 'flyBuild');

  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(core.getBooleanInput).mockReturnValue(false);
    vi.mocked(core.getMultilineInput).mockReturnValue([]);
    vi.mocked(core.getInput).mockImplementation((name: string) =>
      name === 'token' ? 'token' : ''
    );
  });

  it('logs a long error in full and annotates its last Error line', async () => {
    flyBuildMock.mockRejectedValue(new Error(buildLog));

    await main.run();

    expect(core.info).toHaveBeenCalledWith(buildLog);
    expect(core.setFailed).toHaveBeenCalledWith(
      `Command failed: flyctl deploy --build-only\n…\n${flyError}`
    );
  });

  it('annotates a short error as it is', async () => {
    flyBuildMock.mockRejectedValue(new Error('error message'));

    await main.run();

    expect(core.info).not.toHaveBeenCalled();
    expect(core.setFailed).toHaveBeenCalledWith('error message');
  });
});
