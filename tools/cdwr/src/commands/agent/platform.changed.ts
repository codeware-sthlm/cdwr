import {
  type TenantRow,
  type TenantStatus,
  allProblems,
  statusFromProblems
} from '@codeware/shared/util/platform-problems';
import { z } from 'zod';

import { keyHeaders } from '../../services/supabase-rest';

import { type Reading, failed, ok } from './platform.logic';

/** What a row is now: its status, its open problem keys, and whether a source failed to read */
export type RowNow = {
  key: string;
  status: TenantStatus;
  problems: string[];
  failing: boolean;
};

/**
 * A row's `changed_at` column: when its status took the value `value` (ISO), and each open
 * problem key with when it was first seen. `value` is absent on a row written before it was kept.
 */
export const ChangedAtSchema = z.object({
  status: z.string(),
  value: z.enum(['ok', 'warn', 'down', 'off']).optional(),
  problems: z.record(z.string(), z.string())
});

export type ChangedAt = Required<z.infer<typeof ChangedAtSchema>>;

/** The `changed_at` of each row as stored, by row key; a row that does not parse is left out */
export type StoredChanged = Record<string, z.infer<typeof ChangedAtSchema>>;

const RowsSchema = z.array(
  z.object({ key: z.string(), changed_at: z.unknown() })
);

/**
 * One PostgREST read of what the rows say now. A failed read gives a reason, never
 * "nothing stored", so the caller can stamp the run's time and warn without failing.
 */
export const readStored = async (
  base: string,
  key: string,
  signal: AbortSignal
): Promise<Reading<StoredChanged>> => {
  try {
    const res = await fetch(
      `${base}/rest/v1/tenant_state?select=key,changed_at`,
      {
        method: 'GET',
        headers: keyHeaders(key),
        signal
      }
    );
    if (!res.ok) return failed(`Supabase answered ${res.status}`);
    const rows = RowsSchema.parse(await res.json());
    const stored: StoredChanged = {};
    for (const row of rows) {
      const parsed = ChangedAtSchema.safeParse(row.changed_at);
      if (parsed.success) stored[row.key] = parsed.data;
    }
    return ok(stored);
  } catch (error) {
    return failed(error);
  }
};

/** The status and open problems of each row, as the desk derives them */
export const rowsNow = (rows: readonly TenantRow[], now: number): RowNow[] => {
  const problems = allProblems(
    rows.map((row) => ({ row })),
    now
  );
  return rows.map((row) => {
    const own = problems.filter((p) => p.row === row.key);
    return {
      key: row.key,
      status: statusFromProblems(row, own),
      problems: own.map((p) => p.key),
      // A preview that failed to read says nothing of the production status
      failing: Object.keys(row.errors).some((source) => source !== 'previews')
    };
  });
};

const valid = (iso: string): boolean => Number.isFinite(Date.parse(iso));

/**
 * The `changed_at` of each row. A time is carried forward while the status or the problem is
 * unchanged; a cleared problem is dropped; a row or problem `previous` lacks starts at `at`.
 * A row with a source that failed to read keeps its previous status time and every previous
 * problem time, and only gains the problems it now shows: what it lacks may be what failed.
 */
export const trackChanges = (
  previous: Readonly<StoredChanged>,
  current: readonly RowNow[],
  at: string
): Record<string, ChangedAt> => {
  const changedAt: Record<string, ChangedAt> = {};
  for (const row of current) {
    const before = previous[row.key];
    const timed = before !== undefined && valid(before.status);
    // A failed source says nothing about the status either
    const held = row.failing && timed;
    const status =
      before && timed && (held || before.value === row.status)
        ? before.status
        : at;
    const problems: Record<string, string> =
      row.failing && before
        ? Object.fromEntries(
            Object.entries(before.problems).filter(([, seen]) => valid(seen))
          )
        : {};
    for (const key of row.problems) {
      const seen = before?.problems[key];
      problems[key] = seen && valid(seen) ? seen : at;
    }
    changedAt[row.key] = {
      status,
      value: held ? (before?.value ?? row.status) : row.status,
      problems
    };
  }
  return changedAt;
};
