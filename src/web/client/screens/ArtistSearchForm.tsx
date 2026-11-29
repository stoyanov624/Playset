import { Search } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import type { ArtistSuggestion } from "../../shared/index.js";
import type { ApiCallError } from "../api/index.js";
import { Button } from "../components/Button.js";
import { describedByIds, FieldProblem } from "../components/FieldProblem.js";
import { suggestionId, useArtistSuggestions } from "../hooks/useArtistSuggestions.js";
import { useFocusWhen } from "../hooks/useFocusWhen.js";
import { pickedArtistState } from "../navigation-state.js";
import { ArtistSuggestionsPopup } from "./ArtistSuggestionsPopup.js";
import styles from "./form.module.css";

export interface ArtistSearchFormProps {
  /** The searched name from the URL, which the input shows. */
  artist: string;
  searching: boolean;
  /** The server refused the name itself (too long, say): shown on the field, not as a screen error. */
  serverProblem: ApiCallError | null;
  /** The same name was searched again: its URL is already open, so the screen asks again itself. */
  onSearchAgain: () => void;
}

/**
 * Searching puts the name in the URL, so Back and a shared link return to the same candidates.
 * While the Visitor types, Artist suggestions offer a shortcut straight to an Artist's Setlists.
 */
export function ArtistSearchForm({ artist, searching, serverProblem, onSearchAgain }: ArtistSearchFormProps) {
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const messageId = useId();
  const hintId = useId();
  const listId = useId();
  const [value, setValue] = useState(artist);
  const [shownArtist, setShownArtist] = useState(artist);
  const [emptyTried, setEmptyTried] = useState(false);
  if (artist !== shownArtist) {
    setShownArtist(artist);
    setValue(artist);
    setEmptyTried(false);
  }
  useFocusWhen(input, serverProblem !== null);
  const suggestions = useArtistSuggestions(artist);

  function pick(suggestion: ArtistSuggestion) {
    suggestions.stop();
    void navigate(`/artists/${suggestion.mbid}`, { state: pickedArtistState(suggestion) });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    suggestions.stop();
    if (searching) return;
    const name = value.trim();
    if (name === "") {
      setEmptyTried(true);
      input.current?.focus();
      return;
    }
    setEmptyTried(false);
    setValue(name);
    if (name === artist) onSearchAgain();
    else void navigate({ pathname: "/", search: `?artist=${encodeURIComponent(name)}` });
  }

  const problem = emptyTried
    ? { message: "Type an Artist's name to search.", hint: undefined }
    : serverProblem === null
      ? null
      : { message: serverProblem.message, hint: serverProblem.hint };

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <label htmlFor={`${messageId}-input`} className={styles.label}>
        Artist
      </label>
      <div className={problem === null ? styles.row : `${styles.row} ${styles.invalid}`}>
        <div className={styles.field}>
          <input
            ref={input}
            id={`${messageId}-input`}
            className={styles.input}
            name="artist"
            type="search"
            autoComplete="off"
            enterKeyHint="search"
            value={value}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={suggestions.view.kind === "list"}
            aria-controls={listId}
            aria-activedescendant={
              suggestions.highlight === null ? undefined : suggestionId(listId, suggestions.highlight)
            }
            onChange={(event) => {
              suggestions.edited(value, event.target.value);
              setValue(event.target.value);
            }}
            onKeyDown={(event) => {
              const picked = suggestions.keyDown(event);
              if (picked !== null) pick(picked);
            }}
            onBlur={suggestions.blurred}
            aria-invalid={problem === null ? undefined : "true"}
            aria-describedby={problem === null ? undefined : describedByIds(messageId, hintId, problem.hint)}
          />
          <ArtistSuggestionsPopup
            view={suggestions.view}
            listId={listId}
            highlight={suggestions.highlight}
            onPick={pick}
          />
        </div>
        {problem === null ? null : <FieldProblem messageId={messageId} hintId={hintId} message={problem.message} hint={problem.hint} />}
        <Button type="submit" variant="primary" wide icon={<Search size={20} aria-hidden="true" />} busy={searching}>
          {searching ? "Searching…" : "Search"}
        </Button>
      </div>
    </form>
  );
}
