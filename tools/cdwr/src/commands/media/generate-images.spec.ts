import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import * as replicate from '../../services/replicate';
import { fakeUi } from '../../testing/fake-ui';

import command, { tierOf } from './generate-images';

vi.mock('../../services/infisical', () => ({
  readSecret: vi.fn().mockResolvedValue('token')
}));

vi.mock('../../services/replicate', () => ({
  createPrediction: vi.fn().mockResolvedValue({ id: 'p1', status: 'starting' }),
  pollPrediction: vi.fn().mockResolvedValue({
    id: 'p1',
    status: 'succeeded',
    output: ['https://img.example/hero.jpg']
  }),
  downloadOutput: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]))
}));

vi.stubGlobal('fetch', vi.fn());

describe('tierOf', () => {
  it('is the part after the last slash', () => {
    expect(tierOf('google/nano-banana-2')).toBe('nano-banana-2');
    expect(tierOf('black-forest-labs/flux-1.1-pro-ultra')).toBe(
      'flux-1.1-pro-ultra'
    );
  });

  it('falls back to the whole string without a slash', () => {
    expect(tierOf('standalone')).toBe('standalone');
  });
});

describe('media generate-images', () => {
  let root: string;
  beforeEach(() => {
    vi.clearAllMocks();
    root = mkdtempSync(join(tmpdir(), 'cdwr-media-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('generates the selected shots and writes them under .showcase-images', async () => {
    const ui = fakeUi([], false);
    const stdout: string[] = [];
    const exit = await runCommand({
      name: 'media generate-images',
      command,
      argv: [
        '--set',
        'cdwr-io',
        '--shots',
        'hero',
        '--model',
        'google/nano-banana-2',
        '--yes',
        '--json'
      ],
      root,
      env: { INFISICAL_PROJECT_ID: 'x', INFISICAL_SERVICE_TOKEN: 'y' },
      prefs: memoryPrefs(),
      interactive: false,
      ui,
      history: () => undefined,
      stdout: (text) => stdout.push(text)
    });

    expect(exit).toBe(0);
    expect(stdout).toHaveLength(1);
    const parsed = JSON.parse(stdout[0] ?? '') as { result: string[] };
    expect(parsed.result).toHaveLength(1);
    expect(existsSync(join(root, parsed.result[0] ?? ''))).toBe(true);
    expect(parsed.result[0]).toMatch(/-cdwr-io-nano-banana-2[/\\]hero\.jpg$/);
  });

  const run = async (argv: string[]) => {
    const stdout: string[] = [];
    const ui = fakeUi([], false);
    const exit = await runCommand({
      name: 'media generate-images',
      command,
      argv: [...argv, '--model', 'google/nano-banana-2', '--dry-run', '--json'],
      root,
      env: { INFISICAL_PROJECT_ID: 'x', INFISICAL_SERVICE_TOKEN: 'y' },
      prefs: memoryPrefs(),
      interactive: false,
      ui,
      history: () => undefined,
      stdout: (text) => stdout.push(text)
    });
    return { exit, out: stdout.join(''), ui };
  };

  it('plans every shot of the set when no shots are given', async () => {
    const { exit, out } = await run(['--set', 'tours']);
    expect(exit).toBe(0);
    expect(out.match(/Generate stock-tours-/g)).toHaveLength(14);
  });

  it('plans only the named shots of the set', async () => {
    const { exit, out } = await run([
      '--set',
      'salon',
      '--shots',
      'salon-home-hero-studio'
    ]);
    expect(exit).toBe(0);
    expect(out.match(/Generate salon-/g)).toHaveLength(1);
    expect(replicate.createPrediction).not.toHaveBeenCalled();
  });

  it('refuses a shot that belongs to another set', async () => {
    const { exit, out, ui } = await run(['--set', 'tours', '--shots', 'hero']);
    expect(exit).not.toBe(0);
    expect(`${out}${ui.printed.error.join('\n')}`).toContain(
      "--shots: 'hero' is not one of"
    );
  });

  it('plans every shot when the shots prompt is answered with none', async () => {
    const stdout: string[] = [];
    const ui = fakeUi([[], 'google/nano-banana-2'], true);
    const exit = await runCommand({
      name: 'media generate-images',
      command,
      argv: ['--set', 'tours', '--interactive', '--dry-run'],
      root,
      env: { INFISICAL_PROJECT_ID: 'x', INFISICAL_SERVICE_TOKEN: 'y' },
      prefs: memoryPrefs(),
      interactive: true,
      ui,
      history: () => undefined,
      stdout: (text) => stdout.push(text)
    });
    expect(exit).toBe(0);
    expect(ui.asked).toHaveLength(2);
    const printed =
      Object.values(ui.printed).flat().join('\n') + stdout.join('');
    expect(printed.match(/Generate stock-tours-/g)).toHaveLength(14);
  });
});
