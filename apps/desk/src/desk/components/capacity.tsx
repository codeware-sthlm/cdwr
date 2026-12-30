import { Progress } from '@codeware/shared/ui/shadcn/components/progress';
import { cn } from '@codeware/shared/util/ui';
import type { ComponentProps } from 'react';

import { LIMIT } from '../constants';
import { NONE, hhmm, plural, usd } from '../format';
import type { Model } from '../model';

import { CpuChart } from './charts';

// The Agent page's header meters and its Hosts tab's CPU day

type Tone = 'neutral' | 'ok' | 'warn' | 'bad';

/** The agent PR limit with room for one more is already amber */
const prsTone = (used: number, max: number): Tone =>
  used >= max - 1 ? 'warn' : 'neutral';

const effortTone = (share: number): Tone =>
  share >= 1 ? 'bad' : share >= 0.8 ? 'warn' : 'ok';

export const percent = (share: number): string => `${Math.round(share * 100)}%`;

/** The bar's fill, capped at the track */
const fill = (share: number): number =>
  Number((Math.max(0, Math.min(1, share)) * 100).toFixed(1));

/** The progress indicator's colour: the first child of the track */
const fillTone: Record<Tone, string> = {
  neutral: '*:bg-primary',
  ok: '*:bg-ok',
  warn: '*:bg-warn',
  bad: '*:bg-bad'
};

/** A meter's value takes the amber or red of its tone */
const valueTone: Record<Tone, string> = {
  neutral: '',
  ok: '',
  warn: 'text-warn-text',
  bad: 'text-bad-text'
};

/** A meter's figure */
const MeterValue = ({ className, ...props }: ComponentProps<'b'>) => (
  <b
    className={cn(
      'cap-v font-mono text-sm font-semibold tabular-nums',
      className
    )}
    {...props}
  />
);

/** A meter's note; empty hides it */
const MeterNote = ({ className, ...props }: ComponentProps<'span'>) => (
  <span
    className={cn(
      'cap-note text-xs text-muted-foreground empty:hidden',
      className
    )}
    {...props}
  />
);

const Bar = ({
  share,
  tone,
  label
}: {
  share: number;
  tone: Tone;
  label: string;
}) => (
  <Progress
    value={fill(share)}
    aria-label={label}
    className={cn('h-1.5', fillTone[tone])}
  />
);

export const PrsMeter = ({ m, onOpen }: { m: Model; onOpen: () => void }) => {
  const loaded = m.runs !== null;
  const { used } = m.limits.prs;
  const max = m.limits.prs.max || LIMIT;
  const tone = loaded ? prsTone(used, max) : 'neutral';
  const note = !loaded
    ? ''
    : used >= max
      ? 'no slot free'
      : `${plural(max - used, 'slot', 'slots')} free · merges free a slot live`;
  return (
    <button
      type="button"
      className="flex w-full min-w-0 cursor-pointer flex-col gap-1.5 rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      data-w="limit"
      data-tone={tone}
      onClick={onOpen}
    >
      <span className="flex items-baseline justify-between gap-3 text-sm">
        <span>Agent PRs in flight</span>
        <MeterValue className={valueTone[tone]}>
          {loaded ? `${used} / ${max}` : NONE}
        </MeterValue>
      </span>
      <Bar
        share={loaded ? used / max : 0}
        tone={tone}
        label="Agent PRs in flight"
      />
      <MeterNote>{note}</MeterNote>
    </button>
  );
};

export const EffortMeter = ({ m }: { m: Model }) => {
  const e = m.limits.effort;
  const tone = e ? effortTone(e.share) : 'ok';
  const note =
    m.runs === null
      ? ''
      : e
        ? `${usd(e.spent)} of the ${usd(e.cap)} cap · simulated, nothing billed · resets 00:00`
        : 'not published yet: the scheduler sends it after its next deploy';
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-tone={tone}>
      <span className="flex items-baseline justify-between gap-3 text-sm">
        <span>Agent effort today</span>
        <MeterValue className={valueTone[tone]}>
          {e ? percent(e.share) : NONE}
        </MeterValue>
      </span>
      <Bar share={e ? e.share : 0} tone={tone} label="Agent effort today" />
      <MeterNote>{note}</MeterNote>
    </div>
  );
};

/** The 24 hour CPU line with the runs shaded behind it; nothing without two samples */
export const CpuDay = ({ m }: { m: Model }) => {
  const day = m.cpuDay;
  if (!day || day.points.length < 2) return null;
  const stats = [
    day.idle === null ? '' : `idle ${percent(day.idle)}`,
    day.inRuns === null ? '' : `in runs avg ${percent(day.inRuns)}`,
    day.peak ? `peak ${percent(day.peak.cpu)}` : ''
  ].filter(Boolean);
  return (
    <div className="cap-cpu flex flex-col gap-2">
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{m.nuc?.host ?? 'nuc'} CPU, 24 h · shaded = agent runs</span>
        <span className="cap-stats font-mono text-xs text-foreground">
          {stats.join(' · ')}
        </span>
      </div>
      <div>
        <CpuChart day={day} />
      </div>
      {day.peak ? (
        <p className="text-xs text-muted-foreground">
          Peak {day.peak.ticket ? `during ${day.peak.ticket} ` : ''}at{' '}
          {hhmm(day.peak.at)}
        </p>
      ) : null}
    </div>
  );
};
