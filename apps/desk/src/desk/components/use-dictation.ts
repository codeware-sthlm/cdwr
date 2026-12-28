import { useCallback, useEffect, useRef, useState } from 'react';

/** What the box says when the browser refuses the microphone */
export const MIC_OFF_NOTE = 'Microphone access is off for the desk';
/** What the box says where the API exists but the browser refuses the service, as in a home-screen web app */
export const DICTATION_UNAVAILABLE_NOTE =
  "Dictation isn't available here; use the keyboard's dictation";
const MIC_FAILED_NOTE = 'Dictation stopped, try again';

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

/**
 * Dictation into a text box: `toggle` starts one utterance, which ends on silence or a second
 * toggle. Final words go to `onFinal`, the words still being recognised show as `interim`
 */
export const useDictation = ({
  onFinal
}: {
  onFinal: (text: string) => void;
}) => {
  const [available] = useState(() => recognitionOf(window) !== null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const active = useRef<Recognition | null>(null);
  const final = useRef(onFinal);
  final.current = onFinal;

  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    []
  );

  const toggle = useCallback(() => {
    if (active.current) {
      active.current.stop();
      return;
    }
    const Recognition = recognitionOf(window);
    if (!Recognition) return;
    const recognition = new Recognition();
    recognition.lang = navigator.language;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      let said = '';
      let pending = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (!result) continue;
        if (result.isFinal) said += result[0].transcript;
        else pending += result[0].transcript;
      }
      setError(null);
      setInterim(pending.trim());
      if (said.trim() !== '') final.current(said.trim());
    };
    recognition.onerror = ({ error: code }) => {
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
      if (active.current === recognition) active.current = null;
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
      setError(MIC_FAILED_NOTE);
    }
  }, []);

  const stop = useCallback(() => active.current?.stop(), []);
  const clear = useCallback(() => setError(null), []);

  return { available, listening, interim, error, toggle, stop, clear };
};
