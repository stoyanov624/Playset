// The Artist suggestions query and answer, the source of every Artist candidate, and the
// "MusicBrainz contact" config label (examples S2–S7 of the Artist suggestions contract).
import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  ArtistCandidate,
  ArtistsResponse,
  ArtistSuggestion,
  ArtistSuggestionSource,
  ArtistSuggestionsQuery,
  ArtistSuggestionsResponse,
  ConfigItem,
} from "../../../src/web/shared/index.js";
import {
  adminStatusResponseSchema,
  artistCandidateSchema,
  artistsResponseSchema,
  artistSuggestionSchema,
  artistSuggestionsQuerySchema,
  artistSuggestionsResponseSchema,
} from "../../../src/web/shared/index.js";
import { adminStatusAnswer, changed, genesisSearchAnswer } from "./fixtures/contract-values";

const RADIOHEAD_MBID = "a74b1b7f-71a5-4011-9441-d0b5e4122711";

/** S3: setlist.fm's Radiohead candidate, with a disambiguation. */
function radioheadCandidate() {
  return { name: "Radiohead", mbid: RADIOHEAD_MBID, disambiguation: "English rock band", source: "setlistfm" };
}

/** S4: the MusicBrainz fallback answer for "radiohed" (setlist.fm found no Artist). */
function radiohedFallbackAnswer() {
  return {
    artists: [{ name: "Radiohead", mbid: RADIOHEAD_MBID, disambiguation: "English rock band", source: "musicbrainz" }],
  };
}

/** S5: the Artist suggestions for "arct", in the server's order. */
function arctSuggestionsAnswer() {
  return {
    artists: [
      { name: "Arctic Monkeys", mbid: "ada7a83c-e3e1-40f1-93f9-3e73dbfd2c7c", source: "setlistfm" },
      { name: "Arctic Monkeys Tribute", mbid: "5b0c1a4e-2f0e-4f1a-9a77-1d2b3c4d5e6f", source: "setlistfm" },
      { name: "The Arctic Monkeys Experience", mbid: "7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f", source: "setlistfm" },
    ],
  };
}

/** `count` distinct Artist suggestions, each with a source. */
function suggestions(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    name: `Arctic Tribute ${i + 1}`,
    mbid: `7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e${(i + 10).toString(16).padStart(2, "0")}`,
    source: i % 2 === 0 ? "setlistfm" : "musicbrainz",
  }));
}

describe("Artist suggestions query", () => {
  it.each([
    [{ name: "U2" }, { name: "U2" }],
    [{ name: "MØ" }, { name: "MØ" }],
    [{ name: "  radiohed " }, { name: "radiohed" }],
    [{ name: "arctic   monky" }, { name: "arctic   monky" }],
    [{ name: "Arct", _: "1764320000" }, { name: "Arct" }],
    [{ name: "A".repeat(200) }, { name: "A".repeat(200) }],
    [{ name: " " + "A".repeat(200) + " " }, { name: "A".repeat(200) }],
  ])("AC-5: the suggestions query %j parses to %j (trimmed, inner spaces kept, other keys dropped)", (query, parsed) => {
    expect(artistSuggestionsQuerySchema.parse(query)).toEqual(parsed);
  });

  it.each([
    ["no name", {}],
    ["an empty name", { name: "" }],
    ["a whitespace-only name", { name: "   " }],
    ["a 1-character name", { name: "A" }],
    ["a name of 1 character after trimming", { name: " A " }],
    ["201 characters", { name: "A".repeat(201) }],
    ["201 characters after trimming", { name: "  " + "A".repeat(201) + "  " }],
    ["a name given twice (a list)", { name: ["Radiohead", "Muse"] }],
  ])("AC-5: rejects a suggestions query with %s", (_why, query) => {
    expect(artistSuggestionsQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe("Artist candidate and Artist suggestion", () => {
  const schemas = [
    ["candidate", artistCandidateSchema],
    ["suggestion", artistSuggestionSchema],
  ] as const;

  it.each(schemas)("AC-6: a setlist.fm %s with a disambiguation parses unchanged", (_kind, schema) => {
    expect(schema.parse(radioheadCandidate())).toEqual(radioheadCandidate());
  });

  it.each(schemas)("AC-6: a MusicBrainz %s's mbid is lower-cased and it has no disambiguation key", (_kind, schema) => {
    const parsed = schema.parse({ name: "Radiohead", mbid: RADIOHEAD_MBID.toUpperCase(), source: "musicbrainz" });
    expect(parsed).toEqual({ name: "Radiohead", mbid: RADIOHEAD_MBID, source: "musicbrainz" });
    expect(Object.keys(parsed)).not.toContain("disambiguation");
  });

  const rejected: Array<[string, unknown]> = [
    ["no source", changed(radioheadCandidate(), (d) => { delete d.source; })],
    ["a null source", changed(radioheadCandidate(), (d) => { d.source = null; })],
    ["an empty source", changed(radioheadCandidate(), (d) => { d.source = ""; })],
    ["a differently cased source (SetlistFm)", changed(radioheadCandidate(), (d) => { d.source = "SetlistFm"; })],
    ["an unknown source (spotify)", changed(radioheadCandidate(), (d) => { d.source = "spotify"; })],
    ["an unknown key (score)", changed(radioheadCandidate(), (d) => { d.score = 100; })],
    ["an unknown key (autoPick)", changed(radioheadCandidate(), (d) => { d.autoPick = true; })],
    ["an empty disambiguation", changed(radioheadCandidate(), (d) => { d.disambiguation = ""; })],
    ["an empty name", changed(radioheadCandidate(), (d) => { d.name = ""; })],
    ["an mbid that isn't an mbid", changed(radioheadCandidate(), (d) => { d.mbid = "a74b1b7f"; })],
  ];

  it.each(rejected)("AC-6: both the candidate and the suggestion schema reject a value with %s", (_why, value) => {
    expect(artistCandidateSchema.safeParse(value).success).toBe(false);
    expect(artistSuggestionSchema.safeParse(value).success).toBe(false);
  });

  it("AC-6: both sources parse with both schemas, and the two schemas agree on every example", () => {
    const values: unknown[] = [
      radioheadCandidate(),
      changed(radioheadCandidate(), (d) => { d.source = "musicbrainz"; }),
      ...rejected.map(([, value]) => value),
    ];
    const candidateResults = values.map((value) => artistCandidateSchema.safeParse(value).success);
    const suggestionResults = values.map((value) => artistSuggestionSchema.safeParse(value).success);
    expect(suggestionResults).toEqual(candidateResults);
    expect(candidateResults.slice(0, 2)).toEqual([true, true]);
  });
});

describe("Artist search answer with sources", () => {
  it("AC-7: the Genesis answer, every candidate from setlist.fm, parses unchanged in order", () => {
    const parsed = artistsResponseSchema.parse(genesisSearchAnswer());
    expect(parsed).toEqual(genesisSearchAnswer());
    expect(parsed.artists.map((candidate) => candidate.source)).toEqual(["setlistfm", "setlistfm", "setlistfm"]);
  });

  it("AC-7: the MusicBrainz fallback answer for radiohed parses unchanged", () => {
    expect(artistsResponseSchema.parse(radiohedFallbackAnswer())).toEqual(radiohedFallbackAnswer());
  });

  it("AC-7: no results is still an empty candidate list", () => {
    expect(artistsResponseSchema.parse({ artists: [] })).toEqual({ artists: [] });
  });

  it("AC-7: 10 candidates with sources parse, 11 are rejected", () => {
    expect(artistsResponseSchema.safeParse({ artists: suggestions(10) }).success).toBe(true);
    expect(artistsResponseSchema.safeParse({ artists: suggestions(11) }).success).toBe(false);
  });

  it.each([
    ["Genesis Owusu without source", changed(genesisSearchAnswer(), (d) => { delete d.artists[2].source; })],
    ["an autoPick key at the top level", changed(genesisSearchAnswer(), (d) => { d.autoPick = { name: "Genesis" }; })],
    ["a candidate with source spotify", changed(genesisSearchAnswer(), (d) => { d.artists[0].source = "spotify"; })],
  ])("AC-7: rejects the Genesis answer with %s", (_why, answer) => {
    expect(artistsResponseSchema.safeParse(answer).success).toBe(false);
  });
});

describe("Artist suggestions answer", () => {
  it("AC-8: the arct suggestions parse unchanged, in the order given", () => {
    const parsed = artistSuggestionsResponseSchema.parse(arctSuggestionsAnswer());
    expect(parsed).toEqual(arctSuggestionsAnswer());
    expect(parsed.artists.map((suggestion) => suggestion.name)).toEqual([
      "Arctic Monkeys",
      "Arctic Monkeys Tribute",
      "The Arctic Monkeys Experience",
    ]);
  });

  it("AC-8: the MusicBrainz fallback for radiohed parses as a suggestions answer", () => {
    expect(artistSuggestionsResponseSchema.parse(radiohedFallbackAnswer())).toEqual(radiohedFallbackAnswer());
  });

  it("AC-8: no suggestions is an empty list, an answer", () => {
    expect(artistSuggestionsResponseSchema.parse({ artists: [] })).toEqual({ artists: [] });
  });

  it("AC-8: 8 suggestions parse in order, 9 are rejected", () => {
    const eight = { artists: suggestions(8) };
    expect(artistSuggestionsResponseSchema.parse(eight)).toEqual(eight);
    expect(artistSuggestionsResponseSchema.safeParse({ artists: suggestions(9) }).success).toBe(false);
  });

  it.each([
    ["a top-level unknown key (fallback)", changed(arctSuggestionsAnswer(), (d) => { d.fallback = "used"; })],
    ["a suggestion's unknown key (score)", changed(arctSuggestionsAnswer(), (d) => { d.artists[0].score = 92; })],
    ["a suggestion without source", changed(arctSuggestionsAnswer(), (d) => { delete d.artists[1].source; })],
    ["a suggestion's empty disambiguation", changed(arctSuggestionsAnswer(), (d) => { d.artists[0].disambiguation = ""; })],
    ["a suggestion's null disambiguation", changed(arctSuggestionsAnswer(), (d) => { d.artists[0].disambiguation = null; })],
    ["a suggestion's mbid that isn't an mbid", changed(arctSuggestionsAnswer(), (d) => { d.artists[0].mbid = "a74b1b7f"; })],
    ["no artists key", {}],
  ])("AC-8: rejects the suggestions answer with %s", (_why, answer) => {
    expect(artistSuggestionsResponseSchema.safeParse(answer).success).toBe(false);
  });
});

describe("admin status config with MusicBrainz contact", () => {
  const fiveLabels = (musicBrainzContactPresent: boolean) =>
    changed(adminStatusAnswer(), (d) => {
      d.config = [
        { name: "setlist.fm API key", present: true },
        { name: "Spotify client id", present: true },
        { name: "Host Account id", present: true },
        { name: "Cookie secret", present: true },
        { name: "MusicBrainz contact", present: musicBrainzContactPresent },
      ];
    });

  it.each([[false], [true]])("AC-9: a full status listing all 5 labels, MusicBrainz contact present %s, parses unchanged", (present) => {
    expect(adminStatusResponseSchema.parse(fiveLabels(present))).toEqual(fiveLabels(present));
  });

  it("AC-9: the original four-entry config list still parses", () => {
    expect(adminStatusResponseSchema.parse(adminStatusAnswer())).toEqual(adminStatusAnswer());
  });

  it.each([
    ["the env name PLAYSET_MUSICBRAINZ_CONTACT", { name: "PLAYSET_MUSICBRAINZ_CONTACT", present: false }],
    ["MusicBrainz", { name: "MusicBrainz", present: false }],
    ["musicbrainz contact (lower case)", { name: "musicbrainz contact", present: false }],
    ["a value key", { name: "MusicBrainz contact", present: true, value: "ops@example.org" }],
  ])("AC-9: rejects a config entry named %s", (_why, entry) => {
    const status = changed(adminStatusAnswer(), (d) => { d.config.push(entry); });
    expect(adminStatusResponseSchema.safeParse(status).success).toBe(false);
  });
});

describe("inferred types of the Artist suggestions contract", () => {
  it("AC-10: the source, candidate, suggestion, query, answers and config item have exactly the agreed types", () => {
    expectTypeOf<ArtistSuggestionSource>().toEqualTypeOf<"setlistfm" | "musicbrainz">();
    expectTypeOf<ArtistCandidate>().toEqualTypeOf<{
      name: string;
      mbid: string;
      disambiguation?: string | undefined;
      source: "setlistfm" | "musicbrainz";
    }>();
    expectTypeOf<ArtistCandidate["source"]>().toEqualTypeOf<ArtistSuggestionSource>();
    expectTypeOf<ArtistSuggestion>().toEqualTypeOf<ArtistCandidate>();
    expectTypeOf<ArtistSuggestion>().not.toHaveProperty("autoPick");
    expectTypeOf<ArtistCandidate>().not.toHaveProperty("autoPick");
    expectTypeOf<ArtistSuggestionsQuery>().toEqualTypeOf<{ name: string }>();
    expectTypeOf<ArtistSuggestionsResponse>().toEqualTypeOf<{ artists: ArtistSuggestion[] }>();
    expectTypeOf<ArtistsResponse>().toEqualTypeOf<{ artists: ArtistCandidate[] }>();
    expectTypeOf<ConfigItem>().toEqualTypeOf<
      "setlist.fm API key" | "Spotify client id" | "Host Account id" | "Cookie secret" | "MusicBrainz contact"
    >();
  });

  it("AC-10: each new schema parses to its exported type", () => {
    expectTypeOf(artistSuggestionSchema.parse).returns.toEqualTypeOf<ArtistSuggestion>();
    expectTypeOf(artistSuggestionsQuerySchema.parse).returns.toEqualTypeOf<ArtistSuggestionsQuery>();
    expectTypeOf(artistSuggestionsResponseSchema.parse).returns.toEqualTypeOf<ArtistSuggestionsResponse>();
    const parsed = artistSuggestionsResponseSchema.parse(arctSuggestionsAnswer());
    expectTypeOf(parsed).toEqualTypeOf<ArtistSuggestionsResponse>();
    expect(parsed.artists[0]?.source).toBe("setlistfm");
  });
});
