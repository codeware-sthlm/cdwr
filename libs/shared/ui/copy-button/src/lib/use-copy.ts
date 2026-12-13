'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Copies text to the clipboard, and says for a moment that it did.
 *
 * `copied` stays false when the browser refuses, as on a page served over
 * plain http, so a confirmation never claims a copy that didn't happen.
 *
 * @param text - What to copy
 * @param ms - How long `copied` stays true
 */
export function useCopy(text: string, ms = 2000) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), ms);
  }, [text, ms]);

  return { copied, copy };
}
