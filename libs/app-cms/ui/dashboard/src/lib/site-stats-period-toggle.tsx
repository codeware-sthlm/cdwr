'use client';

import {
  ToggleGroup,
  ToggleGroupItem
} from '@codeware/shared/ui/shadcn/components/toggle-group';

import type { SiteStatsPeriod } from './types';

export type SiteStatsPeriodToggleProps = {
  period: SiteStatsPeriod;
  onPeriodChange: (period: SiteStatsPeriod) => void;
  labels: {
    /** Accessible name of the toggle */
    period: string;
    week: string;
    month: string;
  };
};

const PERIODS = ['week', 'month'] as const satisfies readonly SiteStatsPeriod[];

/** The 7 or 30 days switch; one option is always active */
export function SiteStatsPeriodToggle({
  period,
  onPeriodChange,
  labels
}: SiteStatsPeriodToggleProps) {
  return (
    <ToggleGroup
      type="single"
      value={period}
      onValueChange={(next) => {
        const chosen = PERIODS.find((option) => option === next);
        if (chosen) onPeriodChange(chosen);
      }}
      aria-label={labels.period}
      variant="segmented"
      size="sm"
      className="self-start"
    >
      {PERIODS.map((option) => (
        <ToggleGroupItem key={option} value={option}>
          {labels[option]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
