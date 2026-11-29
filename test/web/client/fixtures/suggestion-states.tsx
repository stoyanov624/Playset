// The screen states the Artist suggestions add (Start and candidates with the popup in each of its
// states, and the Setlist list of an Artist setlist.fm doesn't know), opened with real timers so
// every page-wide check (axe, one h1, icons, words) can run on them.
import { screen, waitFor } from "@testing-library/react";
import { expect } from "vitest";
import type { ArtistSetlistsResponse, ArtistSuggestionsResponse } from "../../../../src/web/shared/index.js";
import { deferred, fakeApi } from "./fake-api";
import { findByLine, openApp } from "./dom";
import {
  PEARL_JAM_MBID,
  arcticMonkeysCandidates,
  arctSuggestions,
  noSuggestions,
  nordlysTrioPage,
  nordlysTrioSuggestions,
  radioheadMusicBrainzCandidates,
  radioheadMusicBrainzSuggestions,
  unknownArtistPage,
} from "./values";

export const MUSICBRAINZ_NOTE = "Nothing on setlist.fm by that name. Close matches:";
export const NO_SUGGESTIONS_LINE = "No suggestions. Press Search to look on setlist.fm.";
export const UNKNOWN_ARTIST_HEADING = "No Setlists on setlist.fm";
export const UNKNOWN_ARTIST_LINE = "setlist.fm has no Setlists for this Artist yet.";
export const MUSICBRAINZ_SENTENCE = "This Artist was found on MusicBrainz, so setlist.fm may not know it.";

export interface SuggestionScreenState {
  /** Server data shown as given, left out of the word check (longest first). */
  serverWords?: string[];
}

/** Disambiguations are setlist.fm's or MusicBrainz's words, not the app's. */
const ARCTIC_MONKEYS_WORDS = ["English rock band from Sheffield", "1960s cover act"];
const RADIOHEAD_WORDS = ["English rock band"];

function artistInput(): HTMLElement {
  return screen.getByRole("combobox", { name: "Artist" });
}

async function startWithList() {
  const opened = openApp(fakeApi({ suggestArtists: async () => arctSuggestions() }), "/");
  await opened.user.type(artistInput(), "arct");
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));
  return opened;
}

export const SUGGESTION_STATES: Array<[string, () => Promise<SuggestionScreenState | void>]> = [
  ["Start with the suggestion list open and nothing highlighted", async () => {
    await startWithList();
    return { serverWords: ARCTIC_MONKEYS_WORDS };
  }],
  ["Start with a suggestion highlighted", async () => {
    const { user } = await startWithList();
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(screen.getAllByRole("option")[0]?.getAttribute("aria-selected")).toBe("true"));
    return { serverWords: ARCTIC_MONKEYS_WORDS };
  }],
  ["Start with the MusicBrainz note above the suggestions", async () => {
    const { user } = openApp(fakeApi({ suggestArtists: async () => radioheadMusicBrainzSuggestions() }), "/");
    await user.type(artistInput(), "radiohed");
    await findByLine(MUSICBRAINZ_NOTE);
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(1));
    return { serverWords: RADIOHEAD_WORDS };
  }],
  ["Start with Looking…", async () => {
    const { user } = openApp(fakeApi({ suggestArtists: () => deferred<ArtistSuggestionsResponse>().promise }), "/");
    await user.type(artistInput(), "arct");
    await findByLine("Looking…");
  }],
  ["Start with the no-suggestions line", async () => {
    const { user } = openApp(fakeApi({ suggestArtists: async () => noSuggestions() }), "/");
    await user.type(artistInput(), "xq");
    await findByLine(NO_SUGGESTIONS_LINE);
  }],
  ["Start with the popup closed by Escape", async () => {
    const { user } = await startWithList();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryAllByRole("option")).toHaveLength(0));
  }],
  ["the candidates with the MusicBrainz note", async () => {
    openApp(fakeApi({ searchArtists: async () => radioheadMusicBrainzCandidates() }), "/?artist=radiohed");
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    await findByLine(MUSICBRAINZ_NOTE);
    return { serverWords: RADIOHEAD_WORDS };
  }],
  ["the candidates screen with the suggestion list open", async () => {
    const { user } = openApp(
      fakeApi({ searchArtists: async () => arcticMonkeysCandidates(), suggestArtists: async () => arctSuggestions() }),
      "/?artist=arctic%20monkeys",
    );
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    await user.type(artistInput(), "x");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));
    return { serverWords: ARCTIC_MONKEYS_WORDS };
  }],
  ["the unknown-Artist page with a picked name and the MusicBrainz sentence", async () => {
    const { user } = openApp(
      fakeApi({ suggestArtists: async () => nordlysTrioSuggestions(), getArtistSetlists: async () => nordlysTrioPage() }),
      "/",
    );
    await user.type(artistInput(), "nordlys trio");
    const [option] = await screen.findAllByRole("option");
    if (!option) throw new Error("no suggestion to pick");
    await user.click(option);
    await screen.findByRole("heading", { level: 2, name: UNKNOWN_ARTIST_HEADING });
    await findByLine(MUSICBRAINZ_SENTENCE);
  }],
  ["the unknown-Artist page opened directly", async () => {
    openApp(
      fakeApi({ getArtistSetlists: async (): Promise<ArtistSetlistsResponse> => unknownArtistPage() }),
      `/artists/${PEARL_JAM_MBID}`,
    );
    await screen.findByRole("heading", { level: 2, name: UNKNOWN_ARTIST_HEADING });
    await screen.findByRole("heading", { level: 1, name: "Artist" });
  }],
];
