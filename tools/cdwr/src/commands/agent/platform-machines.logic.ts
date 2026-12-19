import { isPreviewEntry } from '@codeware/shared/util/platform-problems';

import {
  type MachineInput,
  type Reading,
  machineState
} from './platform.logic';

/** The stored `tenant_state` rows: their key and the `apps` jsonb as the database holds it */
export type StoredApps = { key: string; apps: unknown[] | null }[];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The name of a stored app, when it is an object that has one */
export const storedAppName = (app: unknown): string | null =>
  isRecord(app) && typeof app['app'] === 'string' ? app['app'] : null;

/** The release version a stored machine of the app holds for a commit; null when none is known */
const versionOf = (app: Record<string, unknown>, sha: string | null) => {
  if (sha === null || !Array.isArray(app['machines'])) return null;
  for (const machine of app['machines'] as unknown[]) {
    if (
      isRecord(machine) &&
      machine['sha'] === sha &&
      typeof machine['version'] === 'string'
    ) {
      return machine['version'];
    }
  }
  return null;
};

/**
 * The stored apps with the machines read now. A machine keeps the release version the
 * stored row held for its commit, and has none for a new commit until the next
 * platform-record. Everything else of an app stays as stored. A row is returned only
 * when one of its apps was replaced; an app whose reading failed is left as it is.
 */
export const refreshMachines = (
  stored: StoredApps,
  read: Record<string, Reading<MachineInput[]>>,
  at: string
): {
  rows: { key: string; apps: unknown[] }[];
  read: string[];
  errors: Record<string, string>;
} => {
  const rows: { key: string; apps: unknown[] }[] = [];
  const replaced = new Set<string>();
  const errors: Record<string, string> = {};
  for (const row of stored) {
    let touched = false;
    const apps = (row.apps ?? []).map((app) => {
      const name = storedAppName(app);
      const reading = name === null ? undefined : read[name];
      if (!isRecord(app) || name === null || !reading || isPreviewEntry(app))
        return app;
      if (!reading.ok) {
        errors[name] = reading.reason;
        return app;
      }
      touched = true;
      replaced.add(name);
      const machines = reading.value.map((m) => {
        const state = machineState(m);
        return { ...state, version: versionOf(app, state.sha) };
      });
      // A commit the stored machines didn't run leaves behind unknown until platform-record
      // reads the release tags again, so a deployed app never reads as behind meanwhile
      const known = new Set(
        (Array.isArray(app['machines']) ? (app['machines'] as unknown[]) : [])
          .filter(isRecord)
          .map((m) => m['sha'])
      );
      const moved = machines.some((m) => m.sha !== null && !known.has(m.sha));
      return {
        ...app,
        machines,
        ...(moved ? { behind: null } : {}),
        machinesAt: at
      };
    });
    if (touched) rows.push({ key: row.key, apps });
  }
  return { rows, read: [...replaced], errors };
};
