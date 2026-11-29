// Finding the Artist: setlist.fm first, and MusicBrainz's fuzzy matches when setlist.fm has no Artist for
// the typed name (a typo, most often). Both steps use the same fallback, so Search and the suggestions
// shown while typing never disagree. MusicBrainz trouble is never an error: the fallback is simply missing.
import type { MusicBrainzArtist } from "../musicbrainz/index.js";
import { ArtistNotFoundError, type ArtistCandidate } from "../setlistfm/index.js";
import { throwIfCancelled, unlessCancelled } from "./cancellation.js";
import { RunCancelledError } from "./errors.js";
import type {
  ArtistSuggestion,
  ArtistSuggestionSource,
  FoundArtists,
  SetlistBrowsingServices,
  SuggestArtistsOptions,
  SuggestArtistsResult,
} from "./types.js";

/** At most this many Artists are suggested while typing. */
const MAX_SUGGESTIONS = 8;
/** Shorter names match too much on MusicBrainz to be worth a fuzzy search. */
const MIN_FALLBACK_NAME_LENGTH = 3;

type ArtistServices = Pick<SetlistBrowsingServices, "findArtistCandidates" | "searchMusicBrainzArtists">;

/** What became of asking MusicBrainz: its Artists, or why there are none. */
type FallbackOutcome = { fallback: "used"; artists: MusicBrainzArtist[] } | { fallback: "off" | "unavailable" };

/**
 * The Artists found for a typed name: setlist.fm's, with `autoPick` only when exactly one is an exact match;
 * otherwise MusicBrainz's close matches, which are never picked for the Visitor. "Artist not found" when
 * neither has one.
 */
export async function findArtists(services: ArtistServices, name: string): Promise<FoundArtists> {
  let found;
  try {
    found = await services.findArtistCandidates(name);
  } catch (err) {
    if (!(err instanceof ArtistNotFoundError)) throw err;
    const outcome = await askMusicBrainz(services, typedName(name), undefined);
    if (outcome.fallback !== "used") throw err;
    const candidates = musicBrainzSuggestions(outcome.artists);
    if (candidates.length === 0) throw err;
    return { candidates };
  }
  const candidates = found.candidates.map((candidate) => suggestionOf(candidate, "setlistfm"));
  return found.autoPick === undefined
    ? { candidates }
    : { candidates, autoPick: suggestionOf(found.autoPick, "setlistfm") };
}

/**
 * Up to 8 Artists for a typed, possibly partial name: setlist.fm's when it has any, otherwise MusicBrainz's
 * close matches. Stateless and cheap enough to ask on every pause in typing.
 */
export async function suggestArtists(
  services: ArtistServices,
  name: string,
  { signal }: SuggestArtistsOptions = {},
): Promise<SuggestArtistsResult> {
  throwIfCancelled(signal);
  const typed = typedName(name);
  if (typed === "") return { suggestions: [], fallback: "off" };

  let found;
  try {
    found = await unlessCancelled(signal, () => services.findArtistCandidates(typed));
  } catch (err) {
    if (!(err instanceof ArtistNotFoundError)) throw err;
    const outcome = await askMusicBrainz(services, typed, signal);
    return outcome.fallback === "used"
      ? { suggestions: musicBrainzSuggestions(outcome.artists), fallback: "used" }
      : { suggestions: [], fallback: outcome.fallback };
  }
  // An Artist without an mbid could not be opened, so it is never suggested.
  const usable = found.candidates.filter((candidate) => candidate.mbid !== "");
  const suggestions = firstPerMbid(usable)
    .slice(0, MAX_SUGGESTIONS)
    .map((candidate) => suggestionOf(candidate, "setlistfm"));
  return { suggestions, fallback: "not-needed" };
}

/** The name as typed, with outer whitespace removed and inner runs of whitespace read as one space. */
function typedName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/**
 * MusicBrainz's Artists for a name setlist.fm has none for. A failure of any kind means "unavailable",
 * except the Visitor's own cancel, which ends the step as cancelled.
 */
async function askMusicBrainz(
  services: ArtistServices,
  typed: string,
  signal: AbortSignal | undefined,
): Promise<FallbackOutcome> {
  const search = services.searchMusicBrainzArtists;
  if (search === undefined || [...typed].length < MIN_FALLBACK_NAME_LENGTH) return { fallback: "off" };
  try {
    return { fallback: "used", artists: await unlessCancelled(signal, () => search(typed, { signal })) };
  } catch (err) {
    if (err instanceof RunCancelledError || signal?.aborted) throw new RunCancelledError();
    return { fallback: "unavailable" };
  }
}

function musicBrainzSuggestions(artists: readonly MusicBrainzArtist[]): ArtistSuggestion[] {
  return firstPerMbid(artists)
    .slice(0, MAX_SUGGESTIONS)
    .map((artist) => suggestionOf(artist, "musicbrainz"));
}

/** The same Artist listed twice (its mbid in other letter case) is offered once, where it first appears. */
function firstPerMbid<T extends { mbid: string }>(artists: readonly T[]): T[] {
  const seen = new Set<string>();
  return artists.filter((artist) => {
    const key = artist.mbid.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function suggestionOf(artist: ArtistCandidate | MusicBrainzArtist, source: ArtistSuggestionSource): ArtistSuggestion {
  const { name, mbid, disambiguation } = artist;
  return disambiguation ? { name, mbid, disambiguation, source } : { name, mbid, source };
}
