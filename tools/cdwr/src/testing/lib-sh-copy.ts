import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FROM = '! -e /opt/agent-host/session-launch.sh';
const SOURCE = readFileSync(
  new URL('../../agent-queue/lib.sh', import.meta.url),
  'utf8'
);
if (SOURCE.split(FROM).length !== 2) {
  throw new Error(`lib.sh must contain "${FROM}" exactly once`);
}

// The agent container has the real launcher, so lib.sh would ignore the
// override there: point its existence test into the temp dir.
export const libWithTempLauncher = (dir: string): string => {
  const launcher = join(dir, 'session-launch.sh').replace(/'/g, "'\\''");
  const path = join(dir, 'lib.sh');
  writeFileSync(path, SOURCE.replace(FROM, `! -e '${launcher}'`));
  // usage_hold reads watch.jq (and the guard it includes) from beside lib.sh
  for (const jq of ['watch.jq', 'guard.jq']) {
    copyFileSync(
      new URL(`../../agent-queue/${jq}`, import.meta.url),
      join(dir, jq)
    );
  }
  return path;
};
