'use client';

import {
  ToggleGroup,
  ToggleGroupItem
} from '@codeware/shared/ui/shadcn/components/toggle-group';

export type LimitToggleProps = {
  /** Accessible name describing what the options control. */
  label: string;
  options: readonly number[];
  value: number;
  onValueChange: (value: number) => void;
  className?: string;
};

/**
 * Compact segmented control for picking how many rows a panel shows.
 * All options stay visible — numeric labels keep it narrow.
 */
export function LimitToggle({
  label,
  options,
  value,
  onValueChange,
  className
}: LimitToggleProps) {
  return (
    <ToggleGroup
      type="single"
      value={String(value)}
      onValueChange={(next) => {
        // Ignore deselection — one option is always active
        if (next) onValueChange(Number(next));
      }}
      aria-label={label}
      variant="segmented"
      size="sm"
      className={className}
    >
      {options.map((option) => (
        <ToggleGroupItem key={option} value={String(option)}>
          {option}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
