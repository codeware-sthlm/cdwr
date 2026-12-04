import type { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { isTransientFailure } from '@codeware/shared/util/payload-utils';
import type { ComponentProps } from 'react';

import {
  type BuildStatus,
  type StudioBuild,
  canRebuild,
  isBuiltWithWarnings,
  isServingPrevious,
  shouldPoll,
  showsDiagnostics
} from './build-state';
import { type StudioCopy, defaultStudioCopy, formatSeconds } from './copy';
import {
  type ActionResult,
  type Described,
  type Tone,
  describeAction
} from './last-action';

type BadgeVariant = NonNullable<ComponentProps<typeof Badge>['variant']>;

type BadgeSpec = { label: string; variant: BadgeVariant; tone: Tone };

const statusBadges = (copy: StudioCopy) =>
  ({
    pending: { label: copy.badgePending, variant: 'muted', tone: 'muted' },
    building: { label: copy.badgeBuilding, variant: 'muted', tone: 'muted' },
    ready: { label: copy.badgeReady, variant: 'success', tone: 'ok' },
    failed: { label: copy.badgeFailed, variant: 'destructive', tone: 'error' }
  }) as const satisfies Record<BuildStatus, BadgeSpec>;

const warningBadge = (copy: StudioCopy) =>
  ({
    label: copy.badgeReadyWithWarnings,
    variant: 'warning',
    tone: 'warn'
  }) as const satisfies BadgeSpec;

const notBuiltBadge = (copy: StudioCopy) =>
  ({
    label: copy.badgeNotBuilt,
    variant: 'muted',
    tone: 'muted'
  }) as const satisfies BadgeSpec;

/** Worst last, so a strip takes the tone of its most serious part */
const TONE_ORDER = [
  'muted',
  'ok',
  'warn',
  'error'
] as const satisfies readonly Tone[];

export const worstTone = (tones: readonly Tone[]): Tone =>
  tones.reduce<Tone>(
    (worst, tone) =>
      TONE_ORDER.indexOf(tone) > TONE_ORDER.indexOf(worst) ? tone : worst,
    'muted'
  );

export const buildBadge = (
  build: StudioBuild | null,
  copy: StudioCopy = defaultStudioCopy
): BadgeSpec => {
  if (!build) {
    return notBuiltBadge(copy);
  }
  return isBuiltWithWarnings(build)
    ? warningBadge(copy)
    : statusBadges(copy)[build.status];
};

export const shortHash = (hash: string | null): string | null =>
  hash ? hash.slice(0, 8) : null;

/** Local and readable, in the copy's locale; the stored value when it is not a date */
export const formatBuiltAt = (
  iso: string,
  copy: StudioCopy = defaultStudioCopy
): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(copy.locale, {
        dateStyle: 'medium',
        timeStyle: 'short'
      });
};

const AGO_UNITS = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60]
] as const satisfies ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]>;

/** `5 months ago`; `just now` under a minute; null when it is not a date */
export const formatAgo = (
  iso: string,
  now: number,
  copy: StudioCopy = defaultStudioCopy
): string | null => {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) {
    return null;
  }
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  const unit = AGO_UNITS.find(([, size]) => seconds >= size);
  return unit
    ? new Intl.RelativeTimeFormat(copy.locale, { numeric: 'always' }).format(
        -Math.floor(seconds / unit[1]),
        unit[0]
      )
    : copy.justNow;
};

/** The build in one line, for the row that is always there */
export const buildSummary = (
  build: StudioBuild | null,
  copy: StudioCopy = defaultStudioCopy
): string => {
  if (!build) {
    return copy.summaryNotBuilt;
  }
  switch (build.status) {
    case 'pending':
      return build.stale ? copy.summaryPendingStale : copy.summaryPending;
    case 'building':
      return build.stale ? copy.summaryBuildingStale : copy.summaryBuilding;
    case 'ready':
      return isBuiltWithWarnings(build)
        ? copy.summaryReadyWithWarnings
        : copy.summaryReady;
    case 'failed':
      return `${
        isServingPrevious(build)
          ? copy.summaryFailedServingPrevious
          : copy.summaryFailedNoPrevious
      } ${
        isTransientFailure(build.diagnostics)
          ? copy.summaryFailedTransient
          : copy.summaryFailedNeedsFix
      }`;
  }
};

/** Which step the job reached and how long it took, when known */
export const buildMeta = (
  build: StudioBuild | null,
  copy: StudioCopy = defaultStudioCopy
): string | null => {
  const parts = [
    build?.job?.step ?? null,
    build?.job?.durationMs != null
      ? copy.duration({
          seconds: formatSeconds(build.job.durationMs, copy.locale)
        })
      : null
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
};

export type StripModel = {
  tone: Tone;
  badge: BadgeSpec;
  /** The build in one line */
  summary: string;
  /** Whether the build is queued or running */
  inFlight: boolean;
  /** When a ready build was built, as stored */
  builtAt: string | null;
  hash: string | null;
  /** Job step and duration, when known */
  meta: string | null;
  action: Described | null;
  /** Whether a rebuild would help: the build failed or has gone quiet */
  rebuildable: boolean;
  /** Whether the strip should open by itself */
  expand: boolean;
};

export const stripModel = (
  build: StudioBuild | null,
  last: ActionResult | null,
  copy: StudioCopy = defaultStudioCopy
): StripModel => {
  const badge = buildBadge(build, copy);
  const action = last ? describeAction(last, copy) : null;
  return {
    tone: worstTone([badge.tone, ...(action ? [action.tone] : [])]),
    badge,
    summary: buildSummary(build, copy),
    inFlight: build ? shouldPoll(build.status) : false,
    builtAt: build?.status === 'ready' ? build.builtAt : null,
    hash: shortHash(build?.hash ?? null),
    meta: buildMeta(build, copy),
    action,
    rebuildable: canRebuild(build),
    expand:
      (build?.status === 'failed' && showsDiagnostics(build)) ||
      action?.tone === 'error'
  };
};
