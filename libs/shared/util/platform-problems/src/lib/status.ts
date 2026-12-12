import { SHARED_KEY, type TenantRow } from './model';
import { type Problem, problemsOf } from './problems';

/** `down` when an app's health check fails, `warn` when something is behind or not ready (a switch on with no app on Fly included), `off` when the tenant has no deploy switch on, else `ok` */
export type TenantStatus = 'ok' | 'warn' | 'down' | 'off';

/** The status of a row from its problems, when they are already at hand */
export const statusFromProblems = (
  row: TenantRow,
  found: readonly Pick<Problem, 'severity'>[]
): TenantStatus => {
  if (found.some((p) => p.severity === 'down')) return 'down';
  if (found.length) return 'warn';
  // A switch that was not read says nothing: the tenant is not off for it
  if (
    row.key !== SHARED_KEY &&
    !row.errors['switches'] &&
    !row.switches.some((s) => s.flag === 'on')
  )
    return 'off';
  return 'ok';
};

/** `down` and `warn` come from the row's problems; `main` is no longer compared, the apps' `behind` says it */
export const statusOf = (
  row: TenantRow,
  now: number = Date.now()
): TenantStatus => statusFromProblems(row, problemsOf(row, null, now));
