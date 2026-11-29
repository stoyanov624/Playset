// The Playset core for the web app: the stateless steps from finding an Artist to the Host Account's one
// Setlist Playlist per Setlist, the real setlist.fm and Spotify services behind them, the memory settings
// store and records, the Spotify login calls for the Host Account, and every error a step can raise.
// No terminal or UI code lives here.
export {
  InvalidSetlistPageError,
  MissingSetlistVersionError,
  PartlyUpdatedPlaylistError,
  RunCancelledError,
  SetlistChangedError,
  createMemorySetlistPlaylistRecords,
  createOrUpdateSetlistPlaylist,
  createRunServices,
  findArtists,
  findSetlistPlaylist,
  suggestArtists,
  getSetlist,
  listSetlists,
  prepareSetlist,
  previewMatches,
  type ArtistSuggestion,
  type CreateOrUpdateResult,
  type HostPlaylistServices,
  type MatchPreview,
  type NotAdded,
  type PreparedSetlist,
  type PrepareSetlistOptions,
  type PreviewRow,
  type RunServices,
  type SetlistBrowsingServices,
  type SetlistPlaylistRecord,
  type SetlistPlaylistRecords,
  type SetlistSummaryPage,
  type SuggestArtistsResult,
} from "./run/index.js";
export { SetlistLinkError, readSetlistId } from "./setlist-link/index.js";
export type { IncompleteStatus, Performance, SetlistFmSetlist, Show } from "./performances/index.js";
export {
  SpotifySearchError,
  SpotifySearchRateLimitError,
  type Match,
  type MatchOutcome,
} from "./matching/index.js";
export {
  RateLimitError,
  SpotifyAccountError,
  TokenError,
  buildAuthorizeUrl,
  computeCodeChallenge,
  exchangeAuthorizationCode,
  fetchSpotifyAccount,
  generateCodeVerifier,
  generateState,
  refreshAccessToken,
  type SpotifyAccount,
  type TokenGrant,
} from "./spotify-auth/index.js";
export {
  DescriptionTooLongError,
  NothingToAddError,
  PartlyCreatedPlaylistError,
  PlaylistRateLimitError,
  SpotifyPlaylistError,
} from "./setlist-playlist/index.js";
export {
  ArtistNotFoundError,
  MissingSetlistFmApiKeyError,
  SetlistFmRateLimitError,
  SetlistFmRequestError,
  SetlistNotFoundError,
  type ArtistCandidate,
  type ArtistCandidates,
} from "./setlistfm/index.js";
export { createMemorySettingsStore } from "./settings/index.js";
export { HttpError, PlaysetError } from "./http/index.js";
