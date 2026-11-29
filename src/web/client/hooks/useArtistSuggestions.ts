// Artist suggestions for the Artist field: asked for once the Visitor stops typing, cancelled when
// the text moves on, kept for the visit, and silent when they fail, so they never get in the way
// of Search.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { LIMITS, type ArtistSuggestion, type ArtistSuggestionsResponse } from "../../shared/index.js";
import { ApiCallError } from "../api/index.js";
import { isMusicBrainzAnswer } from "../artist-source.js";
import { useAnnounce } from "../context/announcer.js";
import { useApi } from "../context/api.js";
import { counted } from "../format.js";

/** What shows under the Artist input. */
export type SuggestionsView =
  | { kind: "closed" }
  | { kind: "looking" }
  | { kind: "none" }
  | { kind: "list"; artists: ArtistSuggestion[]; musicBrainz: boolean };

const CLOSED: SuggestionsView = { kind: "closed" };
const LOOKING: SuggestionsView = { kind: "looking" };

/** A text the field asks about; each new one gets its own id so its answer is announced once. */
interface Settled {
  text: string;
  id: number;
}

/** The trimmed text when it is one suggestions can be asked for, else null. */
function askable(value: string): string | null {
  const text = value.trim();
  return text.length >= LIMITS.artistSuggestionMinLength && text.length <= LIMITS.artistNameMaxLength ? text : null;
}

function announcement(answer: ArtistSuggestionsResponse): string {
  const count = answer.artists.length;
  if (count === 0) return "No suggestions";
  if (isMusicBrainzAnswer(answer.artists)) {
    return `Nothing on setlist.fm by that name. ${counted(count, "close match", "close matches")}`;
  }
  return counted(count, "suggestion", "suggestions");
}

function listOf(answer: ArtistSuggestionsResponse): SuggestionsView {
  return answer.artists.length === 0
    ? { kind: "none" }
    : { kind: "list", artists: answer.artists, musicBrainz: isMusicBrainzAnswer(answer.artists) };
}

function suggestionsKey(text: string) {
  return ["artist-suggestions", text] as const;
}

/** The highlighted option, tied to the list it was highlighted in. */
interface Highlight {
  artists: ArtistSuggestion[];
  index: number;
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
  const api = useApi();
  const queryClient = useQueryClient();
  const announce = useAnnounce();
  const [settled, setSettled] = useState<Settled | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  // What showed when the text last changed: a list stays until the next answer replaces it, and
  // "Looking…" stays through the pause instead of flickering.
  const [carried, setCarried] = useState<SuggestionsView>(CLOSED);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const nextId = useRef(0);
  const blockedUntil = useRef(0);
  const handledErrorAt = useRef(0);
  const announcedId = useRef(-1);

  function reset() {
    setSettled(null);
    setWaiting(false);
    setOpen(false);
    setHighlight(null);
    setCarried(CLOSED);
  }

  const [shownKey, setShownKey] = useState(resetKey);
  if (resetKey !== shownKey) {
    setShownKey(resetKey);
    reset();
  }
  // A pause still running for the old name (or a field that is going away) asks for nothing.
  useEffect(() => () => clearTimeout(timer.current), [resetKey]);

  // Leaving the text (a new key, or no key) aborts its request, since the signal is passed on.
  const query = useQuery({
    queryKey: suggestionsKey(settled?.text ?? ""),
    queryFn: ({ queryKey: [, name], signal }) => api.suggestArtists(name, signal),
    enabled: settled !== null,
  });
  const answer = settled === null ? undefined : query.data;
  // A failed text asked again shows "Looking…" while it is retried.
  const failed = settled !== null && query.isError && !query.isFetching;

  let view: SuggestionsView = CLOSED;
  if (open) {
    if (answer !== undefined) view = listOf(answer);
    else if (failed) view = CLOSED;
    else if (carried.kind === "list") view = carried;
    else if ((settled !== null && query.isFetching) || (waiting && carried.kind === "looking")) view = LOOKING;
  }
  // A highlight made in an earlier list that is still showing while the next answer is awaited
  // doesn't carry over to the new list: the Visitor never saw that option highlighted.
  const shownHighlight = view.kind === "list" && highlight !== null && highlight.artists === view.artists ? highlight.index : null;

  // Only a failure that just happened starts a wait, not one kept in the cache from earlier.
  const error = settled === null ? null : query.error;
  const errorAt = query.errorUpdatedAt;
  useEffect(() => {
    if (error === null || errorAt <= handledErrorAt.current) return;
    handledErrorAt.current = errorAt;
    if (error instanceof ApiCallError && error.code === "RATE_LIMITED" && error.retryAfterSeconds !== undefined) {
      blockedUntil.current = Date.now() + error.retryAfterSeconds * 1000;
    }
  }, [error, errorAt]);

  const settledId = settled?.id;
  useEffect(() => {
    if (answer !== undefined && settledId !== undefined && open && announcedId.current !== settledId) {
      announcedId.current = settledId;
      announce(announcement(answer));
    }
  }, [answer, settledId, open, announce]);

  function stop() {
    clearTimeout(timer.current);
    reset();
  }

  function edited(previous: string, next: string) {
    setHighlight(null);
    if (next.trim() === previous.trim()) return;
    clearTimeout(timer.current);
    setCarried(view.kind === "list" || view.kind === "looking" ? view : CLOSED);
    setSettled(null);
    const text = askable(next);
    if (text === null) {
      stop();
      return;
    }
    setOpen(true);
    setWaiting(true);
    timer.current = setTimeout(() => {
      setWaiting(false);
      // Asking again before a rate limit's wait is over would only be refused again, and a list
      // for an earlier text would no longer match what the Visitor typed. A text answered earlier
      // in the visit still shows its answer: that needs no request.
      const answered = queryClient.getQueryData<ArtistSuggestionsResponse>(suggestionsKey(text)) !== undefined;
      if (Date.now() < blockedUntil.current && !answered) {
        setCarried(CLOSED);
        return;
      }
      nextId.current += 1;
      setSettled({ text, id: nextId.current });
    }, LIMITS.artistSuggestionDebounceMs);
  }

  function move(step: 1 | -1, artists: ArtistSuggestion[]) {
    const count = artists.length;
    const index = shownHighlight === null ? (step === 1 ? 0 : count - 1) : (shownHighlight + step + count) % count;
    setHighlight({ artists, index });
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>): ArtistSuggestion | null {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (view.kind === "list") move(1, view.artists);
        else if (!open && answer !== undefined && answer.artists.length > 0) {
          setOpen(true);
          setHighlight({ artists: answer.artists, index: 0 });
        }
        return null;
      case "ArrowUp":
        event.preventDefault();
        if (view.kind === "list") move(-1, view.artists);
        return null;
      case "Escape":
        // A search input's own Escape would clear the text; here it only closes the popup.
        event.preventDefault();
        setOpen(false);
        setHighlight(null);
        return null;
      case "Enter": {
        if (view.kind !== "list" || shownHighlight === null) return null;
        event.preventDefault();
        return view.artists[shownHighlight] ?? null;
      }
      default:
        return null;
    }
  }

  function blurred() {
    setOpen(false);
    setHighlight(null);
  }

  return { view, highlight: shownHighlight, edited, keyDown, blurred, stop };
}
