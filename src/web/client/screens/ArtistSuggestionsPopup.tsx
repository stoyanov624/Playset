import { useEffect, useRef } from "react";
import type { ArtistSuggestion } from "../../shared/index.js";
import { Spinner } from "../components/Spinner.js";
import { suggestionId, type SuggestionsView } from "../hooks/useArtistSuggestions.js";
import { MUSICBRAINZ_NOTE } from "../wording.js";
import styles from "./ArtistSuggestionsPopup.module.css";

export interface ArtistSuggestionsPopupProps {
  view: SuggestionsView;
  listId: string;
  highlight: number | null;
  onPick: (artist: ArtistSuggestion) => void;
}

/**
 * What shows under the Artist input: the suggestion list (after the MusicBrainz note when they are
 * close matches), or one status line. Focus never comes here; the input keeps it.
 */
export function ArtistSuggestionsPopup({ view, listId, highlight, onPick }: ArtistSuggestionsPopupProps) {
  const listRef = useRef<HTMLUListElement>(null);
  // Focus stays in the input, so the browser never scrolls to the option the arrow keys highlight;
  // on a small screen it could sit below the fold. Only the highlight moves this, never the pointer
  // or an arriving answer, and the jump is instant so reduced motion is respected.
  useEffect(() => {
    if (highlight === null) return;
    // Optional call: a page without layout (no rendering engine) may not have scrollIntoView.
    listRef.current?.children[highlight]?.scrollIntoView?.({ block: "nearest" });
  }, [highlight]);

  switch (view.kind) {
    case "closed":
      return null;
    case "looking":
      return (
        <p className={styles.status}>
          <Spinner />
          Looking…
        </p>
      );
    case "none":
      return <p className={styles.status}>No suggestions. Press Search to look on setlist.fm.</p>;
    case "list":
      return (
        <>
          {view.musicBrainz ? <p className={styles.status}>{MUSICBRAINZ_NOTE}</p> : null}
          {/* A native select or datalist can't follow the combobox pattern: the input keeps focus and the
              list is styled in the page flow, so the listbox and option roles go on a plain list. */}
          {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role, jsx-a11y/prefer-tag-over-role */}
          <ul ref={listRef} id={listId} role="listbox" aria-label="Artist suggestions" className={styles.list}>
            {view.artists.map((artist, index) => (
              // Keys reach the options through the input (aria-activedescendant), never by focusing them.
              // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
              <li
                key={artist.mbid}
                id={suggestionId(listId, index)}
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role, jsx-a11y/prefer-tag-over-role
                role="option"
                aria-selected={index === highlight}
                className={styles.option}
                // Keeps focus in the input, so a click picks instead of first closing the popup.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onPick(artist)}
              >
                <span className={styles.name}>{artist.name}</span>
                {artist.disambiguation === undefined ? null : (
                  <span className={styles.disambiguation}>{artist.disambiguation}</span>
                )}
              </li>
            ))}
          </ul>
        </>
      );
  }
}
