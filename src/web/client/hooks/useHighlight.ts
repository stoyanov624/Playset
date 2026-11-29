// The suggestion the arrow keys have highlighted.
import { useState } from "react";
import type { ArtistSuggestion } from "../../shared/index.js";

/** The highlighted option, tied to the list it was highlighted in. */
interface Highlight {
  artists: ArtistSuggestion[];
  index: number;
}

interface HighlightState {
  /** The highlighted option's index in `shownList`, or null. */
  index: number | null;
  /** Moves one option down (1) or up (-1) in `artists`, wrapping at either end. */
  move: (step: 1 | -1, artists: ArtistSuggestion[]) => void;
  highlightFirst: (artists: ArtistSuggestion[]) => void;
  clear: () => void;
}

/** `shownList` is the list on screen, or null when none shows. */
export function useHighlight(shownList: ArtistSuggestion[] | null): HighlightState {
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  // A highlight made in an earlier list that is still showing while the next answer is awaited
  // doesn't carry over to the new list: the Visitor never saw that option highlighted.
  const index = shownList !== null && highlight !== null && highlight.artists === shownList ? highlight.index : null;

  function move(step: 1 | -1, artists: ArtistSuggestion[]) {
    const count = artists.length;
    setHighlight({ artists, index: index === null ? (step === 1 ? 0 : count - 1) : (index + step + count) % count });
  }

  return {
    index,
    move,
    highlightFirst: (artists) => setHighlight({ artists, index: 0 }),
    clear: () => setHighlight(null),
  };
}
