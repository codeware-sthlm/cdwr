import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Lock } from 'lucide-react';
import { useEffect } from 'react';

import { CHAT_TEXT_MAX } from '../chat-limits';

import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputProvider,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  usePromptInputController
} from './ai-elements/prompt-input';
import { Suggestion, Suggestions } from './ai-elements/suggestion';

const STARTERS = [
  'What is waiting on me?',
  'Draft a ticket for…',
  'Any new Sentry issues?'
] as const;

const Starters = () => {
  const { textInput } = usePromptInputController();
  return (
    <Suggestions>
      {STARTERS.map((text) => (
        <Suggestion key={text} suggestion={text} onClick={textInput.setInput} />
      ))}
    </Suggestions>
  );
};

/** A text asked for from another page (a card's Ask or Sharpen); `seq` counts the asks, so the same text twice fills twice */
export type Prefill = { text: string; seq: number };

/** Puts the asked-for text in the box, once per ask */
const Prefilled = ({ prefill }: { prefill: Prefill | null }) => {
  const { textInput } = usePromptInputController();
  const seq = prefill?.seq ?? null;
  const text = prefill?.text ?? '';
  useEffect(() => {
    if (seq !== null) textInput.setInput(text);
    // The box is filled once per ask, not on each keystroke it makes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq]);
  return null;
};

/** The message box; the starters show while the thread is empty. The text stays when the send fails */
export const Composer = ({
  empty,
  canPost,
  sending,
  note,
  prefill = null,
  onSend
}: {
  /** Text another page asked the box to start with */
  prefill?: Prefill | null;
  empty: boolean;
  /** A message can be posted now */
  canPost: boolean;
  sending: boolean;
  /** Why the last message was not sent */
  note: string | null;
  onSend: (text: string) => Promise<boolean>;
}) => (
  <PromptInputProvider>
    <Prefilled prefill={prefill} />
    <div className="sticky bottom-above-tabs z-10 flex shrink-0 flex-col gap-3 border-t bg-card p-3 md:bottom-0 xl:static">
      {empty ? <Starters /> : null}
      <PromptInput
        onSubmit={async ({ text }) => {
          // A refused send keeps the text for another try
          if (!(await onSend(text))) throw new Error('not sent');
        }}
      >
        <PromptInputBody>
          <PromptInputTextarea
            placeholder="Message the agent…"
            className="min-h-12"
            maxLength={CHAT_TEXT_MAX}
            disabled={!canPost}
          />
        </PromptInputBody>
        <PromptInputFooter>
          <PromptInputTools />
          <PromptInputSubmit
            status={sending ? 'submitted' : undefined}
            disabled={!canPost}
          />
        </PromptInputFooter>
      </PromptInput>
      {note === null ? null : (
        <p role="alert" className="text-xs text-bad-text" data-send-note>
          {note}
        </p>
      )}
    </div>
  </PromptInputProvider>
);

/** What a closed thread shows in place of the message box */
export const ClosedNote = ({
  busy,
  onNew,
  onReopen
}: {
  busy: boolean;
  onNew: () => void;
  onReopen: () => void;
}) => (
  <div className="flex shrink-0 flex-col gap-3 border-t bg-muted/40 p-3 sm:flex-row sm:items-center">
    <p className="flex flex-1 items-start gap-2 text-xs text-muted-foreground">
      <Lock className="mt-0.5 size-3.5 flex-none" aria-hidden="true" />
      This thread is closed, after 7 days without a message or by you. It stays
      readable; reopen it to write again.
    </p>
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        size="sm"
        className="w-fit"
        disabled={busy}
        data-reopen-thread
        onClick={onReopen}
      >
        Reopen thread
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-fit"
        onClick={onNew}
      >
        Start a new thread
      </Button>
    </div>
  </div>
);
