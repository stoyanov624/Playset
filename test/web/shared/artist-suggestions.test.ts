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

/**
 * Where a rejected value fails: each issue's path ("source", "artists.0.disambiguation"), or
 * "unknown key <k>" for a strict-object rejection. Pinning it shows the value is rejected for the
 * rule under test, not for some other flaw in the example. Empty when the value parses.
 */
function whyRejected(schema: { safeParse(value: unknown): { success: boolean; error?: { issues: unknown[] } } }, value: unknown) {
  const result = schema.safeParse(value);
  const issues = (result.error?.issues ?? []) as Array<{ code: string; path: PropertyKey[]; keys?: string[] }>;
  const reasons = issues.map((issue) =>
    issue.code === "unrecognized_keys" ? `unknown key ${(issue.keys ?? []).join(",")}` : issue.path.join("."),
  );
  return [...new Set(reasons)];
}

/**
 * `count` distinct Artist suggestions, each with a source. The mbid's last two hex digits are
 * `count`'s index plus 10 in hex (0a, 0b, … 14), so every mbid stays a valid, distinct, 12-digit
 * last group for any count up to 245; the "too many" cases then fail only on the count.
 */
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
  ])("AC-5: rejects a suggestions query with %s, on the name", (_why, query) => {
    expect(artistSuggestionsQuerySchema.safeParse(query).success).toBe(false);
    expect(whyRejected(artistSuggestionsQuerySchema, query)).toEqual(["name"]);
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

  // The source rows and unknown keys are AC-6's own examples; the empty disambiguation, empty
  // name and non-mbid rows pin AC-6's "non-empty name, an mbid, disambiguation absent or non-empty".
  const rejected: Array<[string, unknown, string[]]> = [
    ["no source", changed(radioheadCandidate(), (d) => { delete d.source; }), ["source"]],
    ["a null source", changed(radioheadCandidate(), (d) => { d.source = null; }), ["source"]],
    ["an empty source", changed(radioheadCandidate(), (d) => { d.source = ""; }), ["source"]],
    ["a differently cased source (SetlistFm)", changed(radioheadCandidate(), (d) => { d.source = "SetlistFm"; }), ["source"]],
    ["an unknown source (spotify)", changed(radioheadCandidate(), (d) => { d.source = "spotify"; }), ["source"]],
    ["an unknown key (score)", changed(radioheadCandidate(), (d) => { d.score = 100; }), ["unknown key score"]],
    ["an unknown key (autoPick)", changed(radioheadCandidate(), (d) => { d.autoPick = true; }), ["unknown key autoPick"]],
    ["an empty disambiguation", changed(radioheadCandidate(), (d) => { d.disambiguation = ""; }), ["disambiguation"]],
    ["an empty name", changed(radioheadCandidate(), (d) => { d.name = ""; }), ["name"]],
    ["an mbid that isn't an mbid", changed(radioheadCandidate(), (d) => { d.mbid = "a74b1b7f"; }), ["mbid"]],
  ];

  it.each(rejected)("AC-6: both the candidate and the suggestion schema reject a value with %s, on that field", (_why, value, reasons) => {
    expect(artistCandidateSchema.safeParse(value).success).toBe(false);
    expect(artistSuggestionSchema.safeParse(value).success).toBe(false);
    expect(whyRejected(artistCandidateSchema, value)).toEqual(reasons);
    expect(whyRejected(artistSuggestionSchema, value)).toEqual(reasons);
  });

  it("AC-6: both schemas give the same parsed value for every accepted example, both sources included", () => {
    const accepted: unknown[] = [
      radioheadCandidate(),
      changed(radioheadCandidate(), (d) => { d.source = "musicbrainz"; }),
      changed(radioheadCandidate(), (d) => { delete d.disambiguation; }),
      { name: "Radiohead", mbid: RADIOHEAD_MBID.toUpperCase(), source: "musicbrainz" },
    ];
    expect(accepted.map((value) => artistSuggestionSchema.parse(value))).toEqual(
      accepted.map((value) => artistCandidateSchema.parse(value)),
    );
    expect(accepted.map((value) => artistCandidateSchema.parse(value).source)).toEqual([
      "setlistfm",
      "musicbrainz",
      "setlistfm",
      "musicbrainz",
    ]);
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
    expect(whyRejected(artistsResponseSchema, { artists: suggestions(11) })).toEqual(["artists"]);
  });

  it.each([
    ["Genesis Owusu without source", changed(genesisSearchAnswer(), (d) => { delete d.artists[2].source; }), ["artists.2.source"]],
    ["an autoPick key at the top level", changed(genesisSearchAnswer(), (d) => { d.autoPick = { name: "Genesis" }; }), ["unknown key autoPick"]],
    ["a candidate with source spotify", changed(genesisSearchAnswer(), (d) => { d.artists[0].source = "spotify"; }), ["artists.0.source"]],
  ])("AC-7: rejects the Genesis answer with %s, on that field", (_why, answer, reasons) => {
    expect(artistsResponseSchema.safeParse(answer).success).toBe(false);
    expect(whyRejected(artistsResponseSchema, answer)).toEqual(reasons);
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
    expect(whyRejected(artistSuggestionsResponseSchema, { artists: suggestions(9) })).toEqual(["artists"]);
  });

  it.each([
    ["a top-level unknown key (fallback)", changed(arctSuggestionsAnswer(), (d) => { d.fallback = "used"; }), ["unknown key fallback"]],
    ["a suggestion's unknown key (score)", changed(arctSuggestionsAnswer(), (d) => { d.artists[0].score = 92; }), ["unknown key score"]],
    ["a suggestion without source", changed(arctSuggestionsAnswer(), (d) => { delete d.artists[1].source; }), ["artists.1.source"]],
    ["a suggestion's empty disambiguation", changed(arctSuggestionsAnswer(), (d) => { d.artists[0].disambiguation = ""; }), ["artists.0.disambiguation"]],
    ["a suggestion's null disambiguation", changed(arctSuggestionsAnswer(), (d) => { d.artists[0].disambiguation = null; }), ["artists.0.disambiguation"]],
    ["a suggestion's mbid that isn't an mbid", changed(arctSuggestionsAnswer(), (d) => { d.artists[0].mbid = "a74b1b7f"; }), ["artists.0.mbid"]],
    ["no artists key", {}, ["artists"]],
  ])("AC-8: rejects the suggestions answer with %s, on that field", (_why, answer, reasons) => {
    expect(artistSuggestionsResponseSchema.safeParse(answer).success).toBe(false);
    expect(whyRejected(artistSuggestionsResponseSchema, answer)).toEqual(reasons);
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
  ])("AC-9: rejects a config entry named %s, on that entry", (_why, entry) => {
    const status = changed(adminStatusAnswer(), (d) => { d.config.push(entry); });
    expect(adminStatusResponseSchema.safeParse(status).success).toBe(false);
    const reasons = whyRejected(adminStatusResponseSchema, status);
    // The entry is appended after the four base entries, so it sits at config index 4.
    expect(reasons).toEqual([("value" in entry) ? "unknown key value" : "config.4.name"]);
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
    // A runtime check too, because expectTypeOf only gates under `npm run typecheck` (tsconfig
    // includes test/), not under `vitest run`.
    expect(parsed.artists.map((suggestion) => suggestion.source)).toEqual(["setlistfm", "setlistfm", "setlistfm"]);
  });
});
