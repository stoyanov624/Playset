// The suggestion cache: Artist suggestions answers kept in memory by typed name, so Visitors typing the
// same name don't each ask setlist.fm and MusicBrainz again. One per app; a restart empties it.
import type { ArtistSuggestionsResponse } from "../shared/index.js";

/** At most this many typed names are kept; the least recently used one goes first. */
const MAX_ENTRIES = 1000;

/**
 * Two typed names share an answer when they differ only in letter case, Unicode compatibility form or
 * whitespace. Only a caching rule: the core still gets the name as the Visitor typed it.
 */
export function suggestionCacheKeyOf(name: string): string {
  return name.trim().normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
}

export interface SuggestionCache {
  /** The answer kept for the key while it is fresh; a hit makes it the most recently used, but no younger. */
  find(key: string, now: number): ArtistSuggestionsResponse | undefined;
  /** Keeps the answer for `lifetimeMs` from `now`, dropping the least recently used entry when full. */
  store(key: string, answer: ArtistSuggestionsResponse, now: number, lifetimeMs: number): void;
}

export function createSuggestionCache(): SuggestionCache {
  // A Map keeps insertion order, so re-inserting on use makes its first entry the least recently used.
  const entries = new Map<string, { answer: ArtistSuggestionsResponse; freshUntil: number }>();

  return {
    find(key, now) {
      const entry = entries.get(key);
      if (entry === undefined) return undefined;
      entries.delete(key);
      if (now >= entry.freshUntil) return undefined;
      entries.set(key, entry);
      return entry.answer;
    },
    store(key, answer, now, lifetimeMs) {
      entries.delete(key);
      entries.set(key, { answer, freshUntil: now + lifetimeMs });
      for (const oldest of entries.keys()) {
        if (entries.size <= MAX_ENTRIES) break;
        entries.delete(oldest);
      }
    },
  };
}
