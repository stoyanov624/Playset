// Artist suggestions for the Artist field: asked for once the Visitor stops typing, cancelled when
// the text moves on, kept for the visit, and silent when they fail, so they never get in the way
// of Search.
import { useState, type KeyboardEvent } from "react";
import { LIMITS, type ArtistSuggestion, type ArtistSuggestionsResponse } from "../../shared/index.js";
import { isMusicBrainzAnswer } from "../artist-source.js";
import { useAnnouncedAnswer } from "./useAnnouncedAnswer.js";
import { useHighlight } from "./useHighlight.js";
import { useSettledText } from "./useSettledText.js";
import { useSuggestionsAnswer } from "./useSuggestionsAnswer.js";

/** What shows under the Artist input. */
export type SuggestionsView =
  | { kind: "closed" }
  | { kind: "looking" }
  | { kind: "none" }
  | { kind: "list"; artists: ArtistSuggestion[]; musicBrainz: boolean };

const CLOSED: SuggestionsView = { kind: "closed" };
const LOOKING: SuggestionsView = { kind: "looking" };

/** The id of option `index`, which the input's `aria-activedescendant` names when it is highlighted. */
export function suggestionId(listId: string, index: number): string {
  return `${listId}-${index}`;
}

/** The trimmed text when it is one suggestions can be asked for, else null. */
function askableText(value: string): string | null {
  const text = value.trim();
  return text.length >= LIMITS.artistSuggestionMinLength && text.length <= LIMITS.artistNameMaxLength ? text : null;
}

function listOf(answer: ArtistSuggestionsResponse): SuggestionsView {
  return answer.artists.length === 0
    ? { kind: "none" }
    : { kind: "list", artists: answer.artists, musicBrainz: isMusicBrainzAnswer(answer.artists) };
}

interface ViewFacts {
  open: boolean;
  answer: ArtistSuggestionsResponse | undefined;
  failed: boolean;
  /** What showed when the text last changed. */
  carried: SuggestionsView;
  looking: boolean;
}

/** What the popup shows: the answer, else the list still on screen, else "Looking…". */
function viewOf({ open, answer, failed, carried, looking }: ViewFacts): SuggestionsView {
  if (!open) return CLOSED;
  if (answer !== undefined) return listOf(answer);
  if (failed) return CLOSED;
  if (carried.kind === "list") return carried;
  return looking ? LOOKING : CLOSED;
}

interface ArtistSuggestions {
  view: SuggestionsView;
  /** The highlighted option's index in `view`'s list, or null. */
  highlight: number | null;
  /** The Visitor changed the input's text from `previous` to `next`. */
  edited: (previous: string, next: string) => void;
  /** Keys the combobox handles; returns the suggestion Enter picked, if any. */
  keyDown: (event: KeyboardEvent<HTMLInputElement>) => ArtistSuggestion | null;
  /** Focus left the field (Tab, or a click outside): the popup closes without a pick. */
  blurred: () => void;
  /** Search was submitted or a suggestion picked: nothing more is asked or shown for this text. */
  stop: () => void;
}

/**
 * The combobox's state. `resetKey` is the searched name: when it changes the field shows a new
 * search's name, and nothing is asked until the Visitor edits it.
 */
export function useArtistSuggestions(resetKey: string): ArtistSuggestions {
  const settledText = useSettledText(resetKey);
  const { settled, waiting } = settledText;
  const { answer, failed, fetching, mayAsk } = useSuggestionsAnswer(settled?.text ?? null);
  const [open, setOpen] = useState(false);
  // What showed when the text last changed: a list stays until the next answer replaces it, and
  // "Looking…" stays through the pause instead of flickering.
  const [carried, setCarried] = useState<SuggestionsView>(CLOSED);

  const view = viewOf({ open, answer, failed, carried, looking: fetching || (waiting && carried.kind === "looking") });
  const highlight = useHighlight(view.kind === "list" ? view.artists : null);
  useAnnouncedAnswer(answer, settled?.id, open);

  function close() {
    setOpen(false);
    highlight.clear();
  }

  function reset() {
    settledText.clear();
    close();
    setCarried(CLOSED);
  }

  const [shownKey, setShownKey] = useState(resetKey);
  if (resetKey !== shownKey) {
    setShownKey(resetKey);
    reset();
  }

  function stop() {
    settledText.cancel();
    reset();
  }

  function edited(previous: string, next: string) {
    highlight.clear();
    if (next.trim() === previous.trim()) return;
    const text = askableText(next);
    if (text === null) {
      stop();
      return;
    }
    setCarried(view.kind === "list" || view.kind === "looking" ? view : CLOSED);
    setOpen(true);
    // A list for an earlier text would no longer match what the Visitor typed, so a text that may
    // not be asked about yet closes it.
    settledText.settleLater(text, mayAsk, () => setCarried(CLOSED));
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>): ArtistSuggestion | null {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (view.kind === "list") highlight.move(1, view.artists);
        else if (!open && answer !== undefined && answer.artists.length > 0) {
          setOpen(true);
          highlight.highlightFirst(answer.artists);
        }
        return null;
      case "ArrowUp":
        event.preventDefault();
        if (view.kind === "list") highlight.move(-1, view.artists);
        return null;
      case "Escape":
        // A search input's own Escape would clear the text; here it only closes the popup.
        event.preventDefault();
        close();
        return null;
      case "Enter": {
        if (view.kind !== "list" || highlight.index === null) return null;
        event.preventDefault();
        return view.artists[highlight.index] ?? null;
      }
      default:
        return null;
    }
  }

  return { view, highlight: highlight.index, edited, keyDown, blurred: close, stop };
}
