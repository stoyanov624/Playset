// Artist search and Artist suggestions: the typed name and the candidates the Visitor chooses from.
import { z } from "zod";
import { ARTIST_SUGGESTION_SOURCES, LIMITS } from "./constants.js";
import { mbidSchema, nonEmptyString, trimmedQueryValue } from "./primitives.js";

/** One page of candidates is plenty to choose from; a longer list would only bury the right Artist. */
const ARTIST_CANDIDATES_MAX = 10;

export const artistsQuerySchema = z.object({ name: trimmedQueryValue(LIMITS.artistNameMaxLength) });
export type ArtistsQuery = z.output<typeof artistsQuerySchema>;

/** `source` is required, so a candidate whose origin was forgotten fails here instead of being guessed. */
export const artistCandidateSchema = z.strictObject({
  name: nonEmptyString,
  mbid: mbidSchema,
  disambiguation: nonEmptyString.optional(),
  source: z.enum(ARTIST_SUGGESTION_SOURCES),
});
export type ArtistCandidate = z.output<typeof artistCandidateSchema>;

/** The web always shows the list, so the core's auto-pick never travels. */
export const artistsResponseSchema = z.strictObject({
  artists: z.array(artistCandidateSchema).max(ARTIST_CANDIDATES_MAX),
});
export type ArtistsResponse = z.output<typeof artistsResponseSchema>;

/**
 * Only trimmed and bounded here; collapsing inner whitespace is the core's job. The minimum is
 * checked after trimming, so a single letter padded with spaces is still too short.
 */
export const artistSuggestionsQuerySchema = z.object({
  name: trimmedQueryValue(LIMITS.artistNameMaxLength).min(LIMITS.artistSuggestionMinLength),
});
export type ArtistSuggestionsQuery = z.output<typeof artistSuggestionsQuerySchema>;

/** A suggestion is a candidate, so both lists render from one type and `source` means the same in both. */
export const artistSuggestionSchema = artistCandidateSchema;
export type ArtistSuggestion = z.output<typeof artistSuggestionSchema>;

/** No suggestions is an empty list, never NOT_FOUND. */
export const artistSuggestionsResponseSchema = z.strictObject({
  artists: z.array(artistSuggestionSchema).max(LIMITS.artistSuggestionsMax),
});
export type ArtistSuggestionsResponse = z.output<typeof artistSuggestionsResponseSchema>;
