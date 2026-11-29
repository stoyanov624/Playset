import type { Match, MatchOutcome, Miss } from "../matching/index.js";
import type { IncompleteStatus, Performance, SetlistFmSetlist, Show } from "../performances/index.js";
import type {
  CreatedSetlistPlaylist,
  PlaylistToUpdate,
  SetlistPlaylistUpdate,
} from "../setlist-playlist/index.js";
import type { MusicBrainzArtist, SearchMusicBrainzArtistsOptions } from "../musicbrainz/index.js";
import type { SetlistPlaylistRecords } from "./records.js";
import type { ArtistCandidates, SetlistPage } from "../setlistfm/index.js";

/** The new Setlist Playlist, with its share link and the number of Matches added. */
export type CreatedPlaylist = CreatedSetlistPlaylist;

/**
 * Everything the steps need from setlist.fm and Spotify: fakes in tests, the real services from
 * createRunServices in a front-end.
 */
export interface RunServices extends SetlistBrowsingServices, HostPlaylistServices {
  getSetlist(setlistId: string): Promise<SetlistFmSetlist>;
  findMatch(performance: Performance, accessToken: string): Promise<MatchOutcome>;
  createSetlistPlaylist(
    show: Show,
    matches: Match[],
    options: CreateSetlistPlaylistOptions,
  ): Promise<CreatedPlaylist>;
}

/** The Spotify requests the Host Account needs beyond the run's own: updating a Setlist Playlist in place. */
export interface HostPlaylistServices {
  /** Replaces the playlist's tracks with the Matches, then sets its name and description again. */
  updateSetlistPlaylist(
    playlist: PlaylistToUpdate,
    show: Show,
    matches: Match[],
    options: { accessToken: string },
  ): Promise<SetlistPlaylistUpdate>;
}

/** How the Setlist Playlist is created: in the account of the access token, private unless `public`. */
export interface CreateSetlistPlaylistOptions {
  accessToken: string;
  public: boolean;
}

/** The setlist.fm services a front-end needs to let the user pick the Artist and the Show themselves. */
export interface SetlistBrowsingServices {
  /** The Artist search: the candidates and the single exact match, if any. */
  findArtistCandidates(name: string): Promise<ArtistCandidates>;
  /** One page of the Artist's setlists; a page setlist.fm doesn't have is empty with no more. */
  getSetlistPage(mbid: string, page: number): Promise<SetlistPage>;
  /**
   * MusicBrainz's close matches for a misspelt name, asked only when setlist.fm has no Artist for it.
   * Absent when MusicBrainz is not configured: then there is no typo fallback.
   */
  searchMusicBrainzArtists?(name: string, options?: SearchMusicBrainzArtistsOptions): Promise<MusicBrainzArtist[]>;
}

/** Where an Artist suggestion came from. */
export type ArtistSuggestionSource = "setlistfm" | "musicbrainz";

/** An Artist offered for a typed name, marked with where it came from. */
export interface ArtistSuggestion {
  name: string;
  mbid: string;
  /** A short description; absent when none is given. */
  disambiguation?: string;
  source: ArtistSuggestionSource;
}

/**
 * The Artist suggestions for a typed name, and what became of the MusicBrainz fallback: "not-needed" when
 * setlist.fm had Artists, "used" when MusicBrainz answered, "off" when it was not asked although setlist.fm
 * had none, "unavailable" when it was asked and failed.
 */
export interface SuggestArtistsResult {
  suggestions: ArtistSuggestion[];
  fallback: "not-needed" | "used" | "off" | "unavailable";
}

export interface SuggestArtistsOptions {
  /** Ends the step with a RunCancelledError; no further request is sent and a late answer is ignored. */
  signal?: AbortSignal | undefined;
}

/** The Artists found on Search; `autoPick` only ever comes from setlist.fm, never from a fuzzy match. */
export interface FoundArtists {
  candidates: ArtistSuggestion[];
  autoPick?: ArtistSuggestion;
}

/** A short description of one Setlist, enough to pick its Show from a list. */
export interface SetlistSummary {
  /** The setlist.fm setlist id. */
  id: string;
  /** The Show's date as YYYY-MM-DD. */
  date: string;
  venue: string;
  city: string;
  /** Number of Performances: medley parts and Tapes count; snippets and Unknown Songs don't. */
  songCount: number;
  incompleteStatus: IncompleteStatus;
  /** setlist.fm's version of the Setlist; no key when it has none. */
  versionId?: string;
}

/** One page of an Artist's Setlists, placeholders left out. */
export interface SetlistSummaryPage {
  setlists: SetlistSummary[];
  /** Whether setlist.fm has a later page. */
  hasMore: boolean;
}

/** A Setlist with the Tape decisions applied: what would go into the Setlist Playlist and what wouldn't. */
export interface PreparedSetlist {
  show: Show;
  /** Every Performance in played order, except the Tapes that were left out. */
  keptPerformances: Performance[];
  /** In played order. */
  notAdded: NotAdded[];
  incompleteStatus: IncompleteStatus;
  /** The setlist.fm setlist id; no key when the Setlist has none. */
  setlistId?: string;
  /** setlist.fm's version of the Setlist; no key when it has none. */
  versionId?: string;
}

export interface PrepareSetlistOptions {
  /** Whether to keep this Tape; asked once per Tape in played order, each answer awaited. */
  keepTape(tape: Performance): Promise<boolean>;
}

/** The Match or Miss of every kept Performance, before anything is created. */
export interface MatchPreview {
  rows: PreviewRow[];
  /** In played order, repeats included. */
  matches: Match[];
  /** In played order. */
  misses: Miss[];
  playlistName: string;
}

export interface PreviewMatchesOptions {
  /** Told before each Match search. */
  onProgress?: (progress: MatchProgress) => void;
  /** Ends the preview with a RunCancelledError; no further search is made and a late answer is ignored. */
  signal?: AbortSignal | undefined;
  /**
   * Where a preview is cached per setlist id and version. A cached preview is reused (no search, no
   * progress) and a finished preview is saved, but only for a Setlist with an id and a version that keeps
   * no Tape, so a Tape choice never ends up in a preview someone else reuses.
   */
  records?: SetlistPlaylistRecords | undefined;
}

export interface MatchProgress {
  /** 1-based number of the kept Performance about to be matched. */
  n: number;
  total: number;
  performance: Performance;
}

export interface PreviewRow {
  /** 1-based number in played order among the kept Performances. */
  number: number;
  performance: Performance;
  outcome: MatchOutcome;
}

/**
 * A song that is not added: a noted snippet, a Tape (or Tape medley part) that was left out, or an
 * Unknown Song.
 */
export type NotAdded = NotAddedSong | NotAddedUnknownSong;

export interface NotAddedSong {
  name: string;
  reason: "snippet" | "tape";
}

export interface NotAddedUnknownSong {
  reason: "unknown";
  /** Preview number of the last kept Performance played before it; 0 when none (at the start). */
  after: number;
  /** The Unknown Song's info text, trimmed; absent when it has none. */
  info?: string;
}
