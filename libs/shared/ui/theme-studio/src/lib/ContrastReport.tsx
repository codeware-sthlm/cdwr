'use client';

import type { ContrastResult } from '@codeware/shared/util/color';
import { cn } from '@codeware/shared/util/ui';
import { CheckIcon, TriangleAlertIcon } from 'lucide-react';

import { type ContrastReportCopy, defaultThemeStudioCopy } from './copy';

type ContrastReportProps = {
  scheme: string;
  results: Array<ContrastResult>;
  copy?: ContrastReportCopy;
};

/**
 * What a visitor will and will not be able to read.
 *
 * Failures first and always visible; the passes collapse behind a count, since
 * a wall of green hides the one row that matters.
 */
export function ContrastReport({
  scheme,
  results,
  copy = defaultThemeStudioCopy
}: ContrastReportProps) {
  const failures = results.filter(({ passes }) => !passes);
  const passed = results.length - failures.length;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">{scheme}</h3>
        <span
          className={cn(
            'flex items-center gap-1.5 text-xs',
            failures.length
              ? 'text-destructive-subtle'
              : 'text-muted-foreground'
          )}
        >
          {failures.length ? (
            <>
              <TriangleAlertIcon className="size-3.5" />
              {copy.contrastBelowAa({ count: failures.length })}
            </>
          ) : (
            <>
              <CheckIcon className="size-3.5" />
              {copy.contrastPairsPass({ count: passed })}
            </>
          )}
        </span>
      </div>

      {failures.length > 0 && (
        <ul className="space-y-1">
          {failures.map(({ id, ratio, minimum, foreground, background }) => (
            <li
              key={`${foreground}-${background}`}
              className="border-destructive/40 bg-destructive/5 rounded-md border px-2.5 py-1.5 text-xs"
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{copy.contrastUsage[id]}</span>
                <span className="tabular-nums">
                  {ratio.toFixed(2)}:1{' '}
                  <span className="text-muted-foreground">
                    {copy.contrastNeeds({ minimum })}
                  </span>
                </span>
              </div>
              <p className="text-muted-foreground mt-0.5 font-mono text-[11px]">
                {copy.contrastPair({ foreground, background })}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
