import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { NeedsRow } from '../view/overview';

/** What Copy does: copies the text, or selects the node that shows it when the clipboard is blocked */
export type OnCopy = (text: string, shown: HTMLElement) => void;

/** How long Copy says "Copied" */
const COPIED_MS = 2000;

/** A command in a code span with a Copy button beside it, which says "Copied" for a moment */
export const CopyCommand = ({
  command,
  onCopy
}: {
  command: string;
  onCopy: OnCopy;
}) => {
  const shown = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <code
        ref={shown}
        className="bg-muted min-w-0 rounded-sm px-1.5 py-0.5 font-mono text-xs break-all"
        data-command
      >
        {command}
      </code>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`Copy ${command}`}
        data-copy-command
        onClick={() => {
          if (!shown.current) return;
          onCopy(command, shown.current);
          setCopied(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), COPIED_MS);
        }}
      >
        {copied ? <Check /> : <Copy />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
      <span className="sr-only" aria-live="polite">
        {copied ? 'Copied' : ''}
      </span>
    </span>
  );
};

/** The closed tickets a cleanup row names before "+ n more" */
export const CLEANUP_TICKETS = 5;

/** The tickets a gap covers as ids that open their pane, the first few and a count of the rest */
export const TicketIds = ({
  tickets,
  onTicket
}: {
  tickets: NonNullable<NeedsRow['gap']>['tickets'];
  onTicket: (id: string) => void;
}) => (
  <span
    className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs break-all"
    data-gap-tickets
  >
    {tickets.slice(0, CLEANUP_TICKETS).map((t) => (
      <Button
        key={t.id}
        type="button"
        variant="link"
        size="sm"
        className="h-auto p-0 font-mono text-xs"
        title={t.title}
        onClick={() => onTicket(t.id)}
      >
        {t.id}
      </Button>
    ))}
    {tickets.length > CLEANUP_TICKETS ? (
      <span className="text-muted-foreground" data-gap-more>
        + {tickets.length - CLEANUP_TICKETS} more
      </span>
    ) : null}
  </span>
);
