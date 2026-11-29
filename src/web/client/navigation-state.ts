// What one screen tells the next through the browser history: the Artist's name for the Setlist
// list heading, whether the Artist was found on MusicBrainz, and the list a Setlist was opened
// from for its back link. History state, not the URL: a shared or reloaded link can't know where
// the Artist was found.
import type { ArtistCandidate } from "../shared/index.js";

export interface ArtistListState {
  artistName?: string | undefined;
  foundOnMusicBrainz?: boolean | undefined;
}

export interface SetlistState {
  fromList: { mbid: string; artistName?: string | undefined };
}

/** What picking an Artist (a suggestion or a candidate) tells its Setlist list. */
export function pickedArtistState(artist: ArtistCandidate): ArtistListState {
  return artist.source === "musicbrainz" ? { artistName: artist.name, foundOnMusicBrainz: true } : { artistName: artist.name };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function readArtistName(state: unknown): string | undefined {
  return isRecord(state) && typeof state.artistName === "string" ? state.artistName : undefined;
}

export function readFoundOnMusicBrainz(state: unknown): boolean {
  return isRecord(state) && state.foundOnMusicBrainz === true;
}

export function readFromList(state: unknown): SetlistState["fromList"] | undefined {
  if (!isRecord(state) || !isRecord(state.fromList)) return undefined;
  const { mbid, artistName } = state.fromList;
  if (typeof mbid !== "string") return undefined;
  return { mbid, artistName: typeof artistName === "string" ? artistName : undefined };
}
