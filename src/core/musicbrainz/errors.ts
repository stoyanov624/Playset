import { PlaysetError } from "../http/index.js";

/**
 * The MusicBrainz Artist search failed: busy, another status, a network error, an unreadable answer, no
 * answer in time, or the caller gave up. It is only ever a reason to go without the typo fallback.
 */
export class MusicBrainzSearchError extends PlaysetError {}
