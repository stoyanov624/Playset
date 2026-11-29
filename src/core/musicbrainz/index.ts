// MusicBrainz's Artist search, setlist.fm's fallback for misspelt Artist names. Reached by front-ends only
// through the run services.
export {
  createMusicBrainzClient,
  musicBrainzRequestPolicy,
  type MusicBrainzArtist,
  type MusicBrainzClient,
  type MusicBrainzClientDeps,
  type MusicBrainzConfig,
  type SearchMusicBrainzArtistsOptions,
} from "./client.js";
export { MusicBrainzSearchError } from "./errors.js";
