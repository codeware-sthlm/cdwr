import { useCallback, useEffect, useRef, useState } from 'react';

/** What the box says when the browser refuses the microphone */
export const MIC_OFF_NOTE = 'Microphone access is off for the desk';
/** What the box says where the API exists but the browser refuses the service, as in a home-screen web app */
export const DICTATION_UNAVAILABLE_NOTE =
  "Dictation isn't available here; use the keyboard's dictation";
const MIC_FAILED_NOTE = 'Dictation stopped, try again';
/** How long a stopped recognition may still deliver its last words before it is aborted */
export const DICTATION_GRACE_MS = 1500;

// The Web Speech members used; lib.dom has no SpeechRecognition
type RecognitionEvent = {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
};

interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type RecognitionConstructor = new () => Recognition;

const isConstructor = (value: unknown): value is RecognitionConstructor =>
  typeof value === 'function';

/** The browser's recognition, the standard name or the prefixed one; null where there is none */
const recognitionOf = (scope: object): RecognitionConstructor | null => {
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
    const found: unknown = Reflect.get(scope, name);
    if (isConstructor(found)) return found;
  }
  return null;
};

/** A recognition stops answering the page: no handler of it runs again */
const detach = (recognition: Recognition) => {
  recognition.onresult = null;
  recognition.onerror = null;
  recognition.onend = null;
};

/**
 * Dictation into a text box: `toggle` starts one utterance, which ends on silence or a second
 * toggle. Final words go to `onFinal`, the words still being recognised show as `interim`.
 *
 * A second toggle ends the utterance in the hook at once, without waiting for `onend`: iOS WebKit
 * may never fire it after `stop()`, which left the mic dead until a restart. The stopped
 * recognition keeps delivering final words for `DICTATION_GRACE_MS`, then is aborted
 */
export const useDictation = ({
  onFinal
}: {
  onFinal: (text: string) => void;
}) => {
  const [available] = useState(() => recognitionOf(window) !== null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  // A stopped recognition in its grace may still deliver words
  const [settling, setSettling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef<Recognition | null>(null);
  // The stopped recognition in its grace, still allowed to deliver final words
  const ending = useRef<{ recognition: Recognition; timer: number } | null>(
    null
  );
  const final = useRef(onFinal);
  final.current = onFinal;

  /** The recognition in its grace is done: by its own end, by the grace running out, or by a newer one */
  const settle = useCallback((abort: boolean) => {
    const done = ending.current;
    if (!done) return;
    ending.current = null;
    setSettling(false);
    window.clearTimeout(done.timer);
    detach(done.recognition);
    if (abort) done.recognition.abort();
  }, []);

  /** Ends the utterance in the hook at once; the recognition gets its grace */
  const stop = useCallback(() => {
    const recognition = active.current;
    if (!recognition) return;
    active.current = null;
    setListening(false);
    setInterim('');
    settle(true);
    ending.current = {
      recognition,
      timer: window.setTimeout(() => {
        if (ending.current?.recognition === recognition) settle(true);
      }, DICTATION_GRACE_MS)
    };
    setSettling(true);
    try {
      recognition.stop();
    } catch {
      settle(true);
    }
  }, [settle]);

  useEffect(
    () => () => {
      settle(true);
      const recognition = active.current;
      active.current = null;
      if (recognition) {
        detach(recognition);
        recognition.abort();
      }
    },
    [settle]
  );

  const toggle = useCallback(() => {
    if (active.current) {
      stop();
      return;
    }
    const Recognition = recognitionOf(window);
    if (!Recognition) return;
    // One recognition at a time: the last one's grace ends here
    settle(true);
    const recognition = new Recognition();
    recognition.lang = navigator.language;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      const current = active.current === recognition;
      if (!current && ending.current?.recognition !== recognition) return;
      let said = '';
      let pending = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (!result) continue;
        if (result.isFinal) said += result[0].transcript;
        else pending += result[0].transcript;
      }
      // A stopped recognition only delivers its last final words
      if (current) {
        setError(null);
        setInterim(pending.trim());
      }
      if (said.trim() !== '') final.current(said.trim());
    };
    recognition.onerror = ({ error: code }) => {
      if (active.current !== recognition) return;
      // Silence and a stop by the page are not failures
      if (code === 'aborted' || code === 'no-speech') return;
      setError(
        code === 'not-allowed'
          ? MIC_OFF_NOTE
          : code === 'service-not-allowed'
            ? DICTATION_UNAVAILABLE_NOTE
            : MIC_FAILED_NOTE
      );
    };
    recognition.onend = () => {
      if (ending.current?.recognition === recognition) {
        settle(false);
        return;
      }
      if (active.current !== recognition) return;
      active.current = null;
      detach(recognition);
      setListening(false);
      setInterim('');
    };
    setError(null);
    active.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      active.current = null;
      detach(recognition);
      setError(MIC_FAILED_NOTE);
    }
  }, [settle, stop]);

  /** Ends the utterance with no grace: nothing it still hears lands */
  const cancel = useCallback(() => {
    stop();
    settle(true);
  }, [settle, stop]);
  const clear = useCallback(() => setError(null), []);

  return {
    available,
    listening,
    settling,
    interim,
    error,
    toggle,
    cancel,
    clear
  };
};
