import { readFileSync } from 'fs';
import { join } from 'path';

import { next16Version, payloadVersion } from './versions';

const packageRoot = join(__dirname, '..', '..');

const readme = readFileSync(join(packageRoot, 'README.md'), 'utf-8');
const pkg = JSON.parse(
  readFileSync(join(packageRoot, 'package.json'), 'utf-8')
) as {
  version: string;
  dependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
};

const section =
  readme.split('## Versions Compatibility')[1]?.split('\n## ')[0] ?? '';

/** Cells of the table's first data row, unescaped and without backticks */
const topRow = () => {
  const row = section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2)[0];
  const [plugin, nx, payload, react, next] = (row ?? '')
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((cell) => cell.trim().replace(/`/g, '').replace(/\\\|/g, '|'));
  return { plugin, nx, payload, react, next };
};

describe('README versions compatibility', () => {
  it('has the section and its table', () => {
    expect(section).not.toBe('');
    expect(topRow().plugin).toMatch(/^\^\d+\.0\.0$/);
  });

  it('the top row is the published major or the next one', () => {
    const published = Number(pkg.version.split('.')[0]);
    const top = Number(/^\^(\d+)\./.exec(topRow().plugin ?? '')?.[1]);

    expect([published, published + 1]).toContain(top);
  });

  it('the top row has the ranges of package.json', () => {
    const { nx, payload, next } = topRow();
    const nxRanges = Object.entries({
      ...pkg.dependencies,
      ...pkg.peerDependencies
    }).filter(([name]) => name.startsWith('@nx/'));

    expect(nxRanges.length).toBeGreaterThan(0);
    for (const [, range] of nxRanges) {
      expect(nx).toBe(range);
    }
    expect(payload).toBe(pkg.peerDependencies['payload']);
    expect(next).toBe(pkg.peerDependencies['next']);
  });

  it('the notes name the versions the generator installs', () => {
    expect(section).toContain(`installs Payload ${payloadVersion}`);
    expect(section).toContain(`Next.js \`${next16Version}\``);
  });
});
