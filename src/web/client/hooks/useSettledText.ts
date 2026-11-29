// The text the Artist field asks about: it settles only once the Visitor stops typing, so a
// burst of keys asks once.
import { useEffect, useRef, useState } from "react";
import { LIMITS } from "../../shared/index.js";

/** A text the field asks about; each new one gets its own id so its answer is announced once. */
export interface Settled {
  text: string;
  id: number;
}

interface SettledText {
  settled: Settled | null;
  /** The Visitor is still typing: a text is waiting for the pause to end. */
  waiting: boolean;
  /**
   * Starts the pause for `text`. When it ends, the text settles only if `mayAsk` still allows it;
   * otherwise `refused` runs and nothing settles.
   */
  settleLater: (text: string, mayAsk: (text: string) => boolean, refused: () => void) => void;
  /** Forgets the text without touching a running pause; safe during render. */
  clear: () => void;
  /** Ends a running pause and forgets the text. */
  cancel: () => void;
}

/** `resetKey` is the searched name: a pause still running for the old name settles nothing. */
export function useSettledText(resetKey: string): SettledText {
  const [settled, setSettled] = useState<Settled | null>(null);
  const [waiting, setWaiting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const nextId = useRef(0);

  // A pause still running for the old name (or a field that is going away) asks for nothing.
  useEffect(() => () => clearTimeout(timer.current), [resetKey]);

  function clear() {
    setSettled(null);
    setWaiting(false);
  }

  function cancel() {
    clearTimeout(timer.current);
    clear();
  }

  function settleLater(text: string, mayAsk: (text: string) => boolean, refused: () => void) {
    clearTimeout(timer.current);
    setSettled(null);
    setWaiting(true);
    timer.current = setTimeout(() => {
      setWaiting(false);
      if (!mayAsk(text)) {
        refused();
        return;
      }
      nextId.current += 1;
      setSettled({ text, id: nextId.current });
    }, LIMITS.artistSuggestionDebounceMs);
  }

  return { settled, waiting, settleLater, clear, cancel };
}
