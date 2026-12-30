import { cn } from '@codeware/shared/util/ui';
import { cva } from 'class-variance-authority';

import type { FlowGroup } from '../view/flow';

// The phase groups' colours: queued is the desk's off grey, the rest its role colours and the merging violet
export const tint = cva('', {
  variants: {
    group: {
      queued: 'bg-off',
      working: 'bg-planning',
      waiting: 'bg-orchestrating',
      review: 'bg-implementing',
      merging: 'bg-merging'
    }
  }
});

export const fill = cva('', {
  variants: {
    group: {
      queued: 'fill-off',
      working: 'fill-planning',
      waiting: 'fill-orchestrating',
      review: 'fill-implementing',
      merging: 'fill-merging'
    }
  }
});

export const Swatch = ({ group }: { group: FlowGroup }) => (
  <i
    className={cn(
      'inline-block size-2.5 flex-none rounded-xs',
      tint({ group })
    )}
  />
);
