// setlist.fm: the Artist search, an Artist's setlists page by page, and a Setlist by its id.
export { createSetlistFmClient } from "./client.js";
export type {
  ArtistCandidate,
  ArtistCandidates,
  SetlistFmClient,
  SetlistFmClientDeps,
  SetlistPage,
} from "./client.js";
export {
  ArtistNotFoundError,
  MissingSetlistFmApiKeyError,
  SetlistFmRateLimitError,
  SetlistFmRequestError,
  SetlistNotFoundError,
} from "./errors.js";
