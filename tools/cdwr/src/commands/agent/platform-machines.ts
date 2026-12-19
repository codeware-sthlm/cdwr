import { isPreviewEntry } from '@codeware/shared/util/platform-problems';
import { z } from 'zod';

import { splitMulti } from '../../cli/args';
import { defineCommand } from '../../cli/command';
import { input } from '../../cli/inputs';
import { fly } from '../../services/fly';
import { keyHeaders } from '../../services/supabase-rest';

import { refreshMachines, storedAppName } from './platform-machines.logic';
import { type MachineInput, type Reading, failed, ok } from './platform.logic';

const URL_ENV = 'AGENT_SUPABASE_URL';
const KEY_ENV = 'AGENT_SUPABASE_SERVICE_KEY';
const TABLE = 'tenant_state';
const DEADLINE_MS = 60_000;

const RowsSchema = z.array(
  z.object({
    key: z.string(),
    at: z.string(),
    apps: z.array(z.unknown()).nullable()
  })
);

interface Data {
  /** `at` is the row's as read: the PATCH lands only while platform-record has not written since */
  rows: { key: string; at: string; apps: unknown[] }[];
  read: string[];
  errors: Record<string, string>;
  url: string;
  key: string;
}

const none = (): Data => ({
  rows: [],
  read: [],
  errors: {},
  url: '',
  key: ''
});

const readMachines = (app: string): Promise<Reading<MachineInput[]>> =>
  fly()
    .status({ app })
    .then((status) =>
      status ? ok(status.machines) : failed(`${app} was not found`)
    )
    .catch(failed);

export default defineCommand({
  summary: 'Refresh the Fly machine states of the stored platform rows',
  description: `Reads the apps of the stored ${TABLE} rows, runs \`fly status\` for the chosen apps (all stored apps when --app is not given), replaces each app's machines with the machines read now and stamps them \`machinesAt\`. A machine keeps its release version while its commit is unchanged; a new commit has none until the next platform-record. Only the \`apps\` column of the rows it touched is PATCHed: status, changed_at, health and certificates are left to platform-record, and an app whose machines could not be read stays as stored. Needs ${URL_ENV} and ${KEY_ENV}; without them it does nothing. The Fly CLI reads FLY_API_TOKEN. Run by the scheduler every 30 seconds while a site is in motion.`,
  danger: 'mutate',
  // The scheduler runs it every 30 seconds
  history: false,
  inputs: {
    // Empty means every stored app
    app: input.string({
      prompt: 'Which Fly apps?',
      description:
        'Fly apps to read, comma-joined; all stored apps when absent',
      short: 'a',
      flagOnly: true,
      initial: ''
    })
  },

  async plan(ctx, { app }) {
    const url = ctx.env[URL_ENV];
    const key = ctx.env[KEY_ENV];
    const missing = [URL_ENV, KEY_ENV].filter((name) => !ctx.env[name]);
    if (!url || !key || missing.length > 0) {
      return {
        steps: [],
        nothing: `${missing.join(', ')} not set; nothing recorded`,
        data: none()
      };
    }
    // A hung CLI would otherwise hold the scheduler's loop
    const guard = setTimeout(() => process.exit(1), DEADLINE_MS);
    guard.unref();

    const base = url.replace(/\/$/, '');
    const response = await fetch(
      `${base}/rest/v1/${TABLE}?select=key,at,apps`,
      {
        method: 'GET',
        headers: keyHeaders(key),
        signal: AbortSignal.timeout(30_000)
      }
    );
    if (!response.ok) {
      throw new Error(
        `Supabase answered ${response.status} for the ${TABLE} read: ${(await response.text()).slice(0, 200)}`
      );
    }
    const parsed = RowsSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new Error(`The ${TABLE} rows could not be read: unexpected shape`);
    }
    // Each row's `at` stays with it for the conditional PATCH
    const stored = parsed.data;

    const names = new Set(
      stored.flatMap((row) =>
        (row.apps ?? []).flatMap((a) =>
          isPreviewEntry(a) ? [] : (storedAppName(a) ?? [])
        )
      )
    );
    let chosen = [...names];
    const wanted = splitMulti(app);
    if (wanted.length > 0) {
      for (const name of wanted.filter((n) => !names.has(n))) {
        ctx.ui.warn(`${name} is not stored in ${TABLE}; skipped`);
      }
      chosen = wanted.filter((n) => names.has(n));
    }
    const readings = await Promise.all(chosen.map(readMachines));

    const built = refreshMachines(
      stored,
      Object.fromEntries(chosen.map((name, i) => [name, readings[i]])),
      new Date().toISOString()
    );
    if (built.rows.length === 0) {
      return {
        steps: [],
        nothing:
          chosen.length === 0
            ? 'No stored apps to read'
            : `No machines were read: ${Object.entries(built.errors)
                .map(([name, reason]) => `${name}: ${reason}`)
                .join('; ')
                .slice(0, 300)}`,
        data: { ...none(), errors: built.errors }
      };
    }
    if (ctx.flags.dryRun) {
      ctx.ui.table(
        ['key', 'apps read'],
        built.rows.map((row) => [
          row.key,
          built.read
            .filter((name) => row.apps.some((a) => storedAppName(a) === name))
            .join(', ')
        ])
      );
    }
    return {
      steps: built.rows.map((row) => ({
        label: `Update the machines of ${row.key}`,
        detail: `PATCH ${base}/rest/v1/${TABLE}`
      })),
      data: {
        ...built,
        rows: built.rows.map((row) => ({
          ...row,
          at: stored.find((s) => s.key === row.key)?.at ?? ''
        })),
        url,
        key
      }
    };
  },

  async apply(_ctx, { rows, read, errors, url, key }) {
    const base = url.replace(/\/$/, '');
    for (const row of rows) {
      const res = await fetch(
        `${base}/rest/v1/${TABLE}?key=eq.${encodeURIComponent(row.key)}&at=eq.${encodeURIComponent(row.at)}`,
        {
          method: 'PATCH',
          headers: {
            ...keyHeaders(key),
            'Content-Type': 'application/json',
            Prefer: 'return=minimal'
          },
          body: JSON.stringify({ apps: row.apps }),
          signal: AbortSignal.timeout(30_000)
        }
      );
      if (!res.ok) {
        throw new Error(
          `Supabase answered ${res.status} for the ${TABLE} row ${row.key}: ${(await res.text()).slice(0, 200)}`
        );
      }
    }
    return {
      summary: `Updated the machines of ${rows.length} ${TABLE} rows`,
      json: { rows: rows.length, apps: read, errors }
    };
  }
});
