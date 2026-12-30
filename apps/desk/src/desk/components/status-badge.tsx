import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { cva } from 'class-variance-authority';
import type { ReactNode } from 'react';

import type { PrTone } from '../view/pr';
import type { StatusTone } from '../view/queue';

const badge = cva('', {
  variants: {
    tone: {
      ok: 'border-ok/25 bg-ok/12 text-ok-text',
      warn: 'border-warn/25 bg-warn/12 text-warn-text',
      bad: 'border-bad/25 bg-bad/12 text-bad-text',
      info: 'border-info/25 bg-info/12 text-info-text',
      review: 'border-review/25 bg-review/12 text-review-text',
      muted: 'text-muted-foreground'
    }
  }
});

/** A ticket's status, a PR's state or a row's kind, as a pill in the tone of what it says */
export const StatusBadge = ({
  tone,
  title,
  children
}: {
  tone: StatusTone;
  /** The tooltip */
  title?: string;
  children: ReactNode;
}) => (
  <Badge variant="muted" className={badge({ tone })} title={title}>
    {children}
  </Badge>
);

/** Text in the colour of a tone */
export const textTone = cva('', {
  variants: {
    tone: {
      ok: 'text-ok-text',
      warn: 'text-warn-text',
      bad: 'text-bad-text',
      info: 'text-info-text',
      review: 'text-review-text',
      muted: 'text-muted-foreground'
    } satisfies Record<StatusTone, string>
  }
});

/** A dot in the colour of a tone */
export const toneDot = cva('inline-block size-2 flex-none rounded-full', {
  variants: {
    tone: {
      ok: 'bg-ok',
      warn: 'bg-warn',
      bad: 'bg-bad',
      info: 'bg-info',
      review: 'bg-review',
      muted: 'bg-muted-foreground'
    } satisfies Record<StatusTone, string>
  }
});

/** A dot in the colour of a PR's tone */
export const prDot = cva('inline-block size-2 flex-none rounded-full', {
  variants: {
    tone: {
      ok: 'bg-ok',
      bad: 'bg-bad',
      wait: 'bg-warn',
      neutral: 'bg-muted-foreground'
    } satisfies Record<PrTone, string>
  }
});

/** A PR's number behind a dot in the colour of its state */
export const PrMark = ({
  number,
  tone
}: {
  number: number | string;
  tone: PrTone;
}) => (
  <span className="inline-flex items-center gap-1.5 font-mono text-xs">
    <span className={prDot({ tone })} aria-hidden="true" />#{number}
  </span>
);
