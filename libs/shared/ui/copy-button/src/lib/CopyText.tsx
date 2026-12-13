'use client';
import { cn } from '@codeware/shared/util/ui';
import { CheckIcon, ClipboardDocumentIcon } from '@heroicons/react/24/outline';
import { cva } from 'class-variance-authority';

import { useCopy } from './use-copy';

const copyText = cva(
  'bg-muted text-foreground hover:bg-foreground/10 focus-visible:ring-ring inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-1.5 py-0.5 font-mono transition-colors focus-visible:ring-2 focus-visible:outline-none'
);

const mark = cva('size-4 shrink-0', {
  variants: {
    copied: { true: 'text-(--success-subtle)', false: 'text-muted-foreground' }
  }
});

interface CopyTextProps {
  /** What is shown, and copied on a click */
  text: string;
  /** What a click does, as a tooltip and for a screen reader, e.g. "Copy the email" */
  label: string;
  /** Said once the text is copied, e.g. "Copied" */
  copiedLabel: string;
  className?: string;
}

/**
 * A piece of text that copies itself when clicked: the text is the button.
 *
 * The confirmation is shown beside the text and announced through a live
 * region. The labels come in as props, so the caller picks the language.
 */
export const CopyText = ({
  text,
  label,
  copiedLabel,
  className
}: CopyTextProps) => {
  const { copied, copy } = useCopy(text);

  return (
    <span className="inline-flex items-center gap-2">
      <button
        // Never a submit, inside a form such as the admin's login
        type="button"
        onClick={copy}
        title={label}
        className={cn(copyText(), className)}
      >
        <span>{text}</span>
        <span className="sr-only">, {label}</span>
        {copied ? (
          <CheckIcon aria-hidden className={mark({ copied: true })} />
        ) : (
          <ClipboardDocumentIcon
            aria-hidden
            className={mark({ copied: false })}
          />
        )}
      </button>
      <span aria-live="polite" className="text-sm">
        {copied ? copiedLabel : null}
      </span>
    </span>
  );
};
