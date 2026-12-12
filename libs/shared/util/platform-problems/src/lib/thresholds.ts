// The limits and predicates both the status and the problems of a tenant row rest on

/** The share of the usable connection limit from which the shared row warns */
export const DB_CONNECTIONS_WARN_SHARE = 0.8;

/** The connections from which the shared row warns, for a usable limit */
export const connectionsWarnAt = (limit: number): number =>
  Math.ceil(limit * DB_CONNECTIONS_WARN_SHARE);

/** Hours after which the newest database backup is stale: the NUC dumps nightly after 02:00, plus slack */
export const BACKUP_STALE_HOURS = 26;

/** Hours after which the last platform sweep is stale: the NUC sweeps daily after 03:00, plus slack */
export const DRIFT_STALE_HOURS = 26;

/** Hours after which a showcase's last nightly reset is stale: the cms resets at 03:30 Stockholm time, plus slack */
export const SHOWCASE_STALE_HOURS = 26;

/** Hours after which an app's last nightly request is stale: the NUC asks each app from 03:40 Stockholm time, plus slack */
export const PROBE_STALE_HOURS = 26;

/** The share of Brevo's daily send limit from which the shared row warns */
export const MAIL_DAY_WARN_SHARE = 0.8;

/** Whether an app's newest failed send is newer than its newest success, or it has no success; a time that does not parse is none */
export const mailFailing = (app: {
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
}): boolean => {
  const failed = Date.parse(app.lastFailureAt ?? '');
  if (!Number.isFinite(failed)) return false;
  const sent = Date.parse(app.lastSuccessAt ?? '');
  return !Number.isFinite(sent) || failed > sent;
};

/** Whether a sender's domain is one of the tenant's own hostnames or a parent of one */
export const senderOnDomain = (
  senderDomain: string,
  hostnames: readonly string[]
): boolean => {
  const d = senderDomain.toLowerCase();
  return hostnames.some((h) => {
    const host = h.toLowerCase();
    return host === d || host.endsWith(`.${d}`);
  });
};

/** Fly's own word for a certificate that serves */
export const certReady = (state: string): boolean =>
  state.toLowerCase() === 'ready';

/** A certificate that is not ready; `unknown` (Fly was not read) is not one */
export const certPending = (state: string): boolean =>
  !certReady(state) && state !== 'unknown';
