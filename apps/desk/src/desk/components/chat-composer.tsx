import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Lock, Mic } from 'lucide-react';
import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

import { CHAT_TEXT_MAX } from '../chat-limits';

import {
  PromptInput,
  PromptInputBody,
  PromptInputButton,
  PromptInputFooter,
  PromptInputProvider,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  usePromptInputController
} from './ai-elements/prompt-input';
import { Suggestion, Suggestions } from './ai-elements/suggestion';
import { useDictation } from './use-dictation';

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

/** A text asked for from another page (a card's Ask or Sharpen); `seq` counts the asks, so the same text twice fills twice. `focus` also puts the caret at its end */
export type Prefill = { text: string; seq: number; focus?: boolean };

/**
 * Puts the asked-for text in the box, once per ask, and takes the focus when asked to. It runs in
 * a layout effect so the focus lands in the tap that asked, which iOS needs to raise the keyboard.
 * An ask that takes the focus keeps the text the box already holds
 */
const Prefilled = ({
  prefill,
  box,
  onPrefilled
}: {
  prefill: Prefill | null;
  box: RefObject<HTMLTextAreaElement | null>;
  onPrefilled: () => void;
}) => {
  const { textInput } = usePromptInputController();
  const seq = prefill?.seq ?? null;
  const text = prefill?.text ?? '';
  const focus = prefill?.focus ?? false;
  const caretAfter = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (seq === null) return;
    const held = textInput.value;
    const keep = focus && held !== '';
    if (!keep) textInput.setInput(text);
    if (focus) {
      box.current?.focus();
      // A set text is in the box after the next render
      if (keep) box.current?.setSelectionRange(held.length, held.length);
      else caretAfter.current = text;
    }
    onPrefilled();
    // The box is filled once per ask, not on each keystroke it makes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq]);
  useLayoutEffect(() => {
    if (caretAfter.current === null || textInput.value !== caretAfter.current)
      return;
    const { length } = caretAfter.current;
    caretAfter.current = null;
    box.current?.setSelectionRange(length, length);
  }, [textInput.value, box]);
  return null;
};

/** The mic; not drawn where the browser has no speech recognition. It stays usable while listening, to stop */
const Dictation = ({
  available,
  listening,
  interim,
  canPost,
  onToggle
}: {
  available: boolean;
  listening: boolean;
  interim: string;
  canPost: boolean;
  onToggle: () => void;
}) => {
  if (!available) return null;
  return (
    <>
      <PromptInputButton
        variant={listening ? 'default' : 'ghost'}
        className={listening ? 'animate-pulse' : undefined}
        aria-label="Dictate"
        aria-pressed={listening}
        disabled={!canPost && !listening}
        data-dictate
        onClick={onToggle}
      >
        <Mic />
      </PromptInputButton>
      {interim === '' ? null : (
        <span
          className="min-w-0 truncate text-xs text-muted-foreground"
          aria-live="polite"
          data-dictation-interim
        >
          {interim}
        </span>
      )}
    </>
  );
};

const ComposerBox = ({
  empty,
  canPost,
  sending,
  note,
  prefill,
  onPrefilled,
  onSend
}: {
  empty: boolean;
  canPost: boolean;
  sending: boolean;
  note: string | null;
  prefill: Prefill | null;
  onPrefilled: () => void;
  onSend: (text: string) => Promise<boolean>;
}) => {
  const box = useRef<HTMLTextAreaElement | null>(null);
  const { textInput } = usePromptInputController();
  // Dictation appends to the box text
  const value = useRef(textInput.value);
  value.current = textInput.value;
  const {
    available,
    listening,
    settling,
    interim,
    error,
    toggle,
    cancel,
    clear
  } = useDictation({
    onFinal: (said) => {
      const joined =
        value.current === '' || /\s$/.test(value.current)
          ? value.current + said
          : `${value.current} ${said}`;
      value.current = joined.slice(0, CHAT_TEXT_MAX);
      textInput.setInput(value.current);
    }
  });
  // A thread that can't be posted to is not dictated into
  useEffect(() => {
    if (!canPost) cancel();
  }, [canPost, cancel]);
  // A mic refusal is the newer news; a send note clears on the next send
  const shownNote = error ?? note;
  return (
    <>
      <div className="sticky bottom-above-tabs z-10 flex shrink-0 flex-col gap-3 border-t bg-card p-3 md:bottom-0 xl:static">
        {empty ? <Starters /> : null}
        <PromptInput
          onSubmit={async ({ text }) => {
            clear();
            // A refused send keeps the text for another try
            if (!(await onSend(text))) throw new Error('not sent');
          }}
        >
          <PromptInputBody>
            <PromptInputTextarea
              ref={box}
              placeholder="Message the agent…"
              className="min-h-12"
              maxLength={CHAT_TEXT_MAX}
              disabled={!canPost}
            />
          </PromptInputBody>
          <PromptInputFooter>
            <PromptInputTools>
              <Dictation
                available={available}
                listening={listening}
                interim={interim}
                canPost={canPost}
                onToggle={toggle}
              />
            </PromptInputTools>
            {/* Sending mid-dictation would drop the words still being recognised */}
            <PromptInputSubmit
              status={sending ? 'submitted' : undefined}
              disabled={!canPost || listening || settling}
              {...(listening
                ? { 'aria-label': 'Listening…', title: 'Listening…' }
                : {})}
            />
          </PromptInputFooter>
        </PromptInput>
        {shownNote === null ? null : (
          <p role="alert" className="text-xs text-bad-text" data-send-note>
            {shownNote}
          </p>
        )}
      </div>
      {/* After the box, so its ref is set when the layout effect focuses it */}
      <Prefilled prefill={prefill} box={box} onPrefilled={onPrefilled} />
    </>
  );
};

/** The message box; the starters show while the thread is empty. The text stays when the send fails */
export const Composer = ({
  empty,
  canPost,
  sending,
  note,
  prefill = null,
  onPrefilled,
  onSend
}: {
  /** Text another page asked the box to start with */
  prefill?: Prefill | null;
  /** The box has taken the prefill, which is not to be applied again */
  onPrefilled: () => void;
  empty: boolean;
  /** A message can be posted now */
  canPost: boolean;
  sending: boolean;
  /** Why the last message was not sent */
  note: string | null;
  onSend: (text: string) => Promise<boolean>;
}) => (
  <PromptInputProvider>
    <ComposerBox
      empty={empty}
      canPost={canPost}
      sending={sending}
      note={note}
      prefill={prefill}
      onPrefilled={onPrefilled}
      onSend={onSend}
    />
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
