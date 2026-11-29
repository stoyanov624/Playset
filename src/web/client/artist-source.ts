// Where a list of Artists (suggestions or candidates) came from.
import type { ArtistCandidate } from "../shared/index.js";

/** The server asks MusicBrainz only when setlist.fm has none, so one answer is all one source. */
export function isMusicBrainzAnswer(artists: readonly ArtistCandidate[]): boolean {
  return artists[0]?.source === "musicbrainz";
}
