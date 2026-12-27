import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { ExternalLink, Laptop } from 'lucide-react';

import type { Page } from '../view/nav';
import type { Press, RowButton } from '../view/needs-buttons';
import type { PhoneAction } from '../view/phone';

// A waiting item's one action, shared by the Waiting on me card and the Home row so Ready's confirm
// and its state are the same code on both pages.

export type PhoneActions = {
  /** Opens a page of the desk: the chat, or Sites */
  onPage: (page: Page) => void;
  /** A press on Ready: the first asks to confirm, the second sends */
  onReady?: (ticket: string) => void;
  /** The Rerun or Merge button's label, state and press for a stuck PR's action */
  prButton: (
    action: Extract<PhoneAction, { kind: 'rerun' | 'merge' }>
  ) => RowButton;
  /** Sends what a button's press asks for */
  onPress: (press: Press) => void;
};

/** The item's one action: a link out, a page of the desk, or the note that the step needs the Mac */
export const PhoneActionButton = ({
  action,
  onPage,
  onReady,
  prButton,
  onPress
}: {
  action: PhoneAction;
} & PhoneActions) => {
  if (action.kind === 'ready')
    return (
      <span className="flex min-w-0 flex-col items-start gap-1">
        <Button
          size="sm"
          disabled={action.disabled || !onReady}
          onClick={() => onReady?.(action.ticket)}
          data-action="ready"
        >
          {action.label}
        </Button>
        {action.note === null ? null : action.disabled ? (
          <span
            className="text-xs wrap-anywhere text-muted-foreground"
            role="status"
            data-note
          >
            {action.note}
          </span>
        ) : (
          // On an enabled button the note is a refusal, as the Not ready deck shows one
          <span
            className="text-xs wrap-anywhere text-bad-text"
            role="alert"
            data-note
          >
            {action.note}
          </span>
        )}
      </span>
    );
  if (action.kind === 'rerun' || action.kind === 'merge') {
    const b = prButton(action);
    return (
      <span className="flex min-w-0 flex-col items-start gap-1">
        <Button
          size="sm"
          disabled={b.disabled}
          title={b.title}
          onClick={() => onPress(b.press)}
        >
          {b.label}
        </Button>
        {/* A Merge's reason is in its card's why; only a Rerun says it here, and the refusal note replaces it */}
        {action.kind === 'rerun' && b.disabled && b.title && !b.note ? (
          <span
            className="text-xs wrap-anywhere text-muted-foreground"
            role="status"
            data-hint
          >
            {b.title}
          </span>
        ) : null}
        {b.note ? (
          <span className="min-w-0 truncate text-xs text-destructive" data-note>
            {b.note}
          </span>
        ) : null}
      </span>
    );
  }
  if (action.kind === 'mac')
    return (
      <span
        className="flex items-center gap-1.5 text-xs text-muted-foreground"
        data-mac
      >
        <Laptop className="size-3.5" aria-hidden="true" />
        Needs your Mac
      </span>
    );
  if (action.kind === 'page')
    return (
      <Button size="sm" onClick={() => onPage(action.page)}>
        {action.label}
      </Button>
    );
  return (
    <Button size="sm" asChild>
      <a
        href={action.href}
        target="_blank"
        rel="noopener noreferrer"
        data-action={action.kind}
      >
        {action.label}
        <ExternalLink data-icon="inline-end" />
      </a>
    </Button>
  );
};
