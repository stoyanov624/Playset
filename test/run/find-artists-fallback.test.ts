// The find-Artists step (the Search submit) with the MusicBrainz typo fallback, on the real services
// over a fake fetch (no network): setlist.fm candidates unchanged plus `source`, MusicBrainz
// candidates when setlist.fm has none (never auto-picked), "Artist not found" as today otherwise.
// Also: building the services with and without MusicBrainz, fakes written before the fallback,
// and the core entry point.
import { describe, expect, expectTypeOf, it } from "vitest";
import * as core from "../../src/core/index.js";
import {
  ArtistNotFoundError,
  SetlistFmRateLimitError,
  SetlistFmRequestError,
  createMemorySettingsStore,
  createRunServices,
  findArtists,
  suggestArtists,
  type ArtistSuggestion,
  type RunServices,
  type SuggestArtistsResult,
} from "../../src/core/index.js";
import {
  ACDC_ARTISTS,
  ARCTIC_MONKY_ARTISTS,
  MB_CONFIG,
  RADIOHEAD_MBID,
  RADIOHED_ARTISTS,
  T0,
  buildServices,
  captureError,
  errorText,
  json,
  loadMusicBrainz,
  loadSetlistFm,
  makeFakes,
  mbBody,
  mbBusy,
  networkFailure,
  ok,
  setlistFmEmpty,
} from "../musicbrainz/fixtures/fakes";

const ARCTIC_MONKEYS_MBID = "ada7a83c-e3e1-40f1-93f9-3e73dbfd2c7c";
const GENESIS_UK_MBID = "8e3fcd7d-bda1-4ca0-b987-b8528d2ee74e";
const GENESIS_US_MBID = "2f4b1c6e-7a8d-4e9f-b0a1-c2d3e4f5a6b7";
const GENESIS_OWUSU_MBID = "4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d";

const radiohed = () => ok(loadMusicBrainz("search-radiohed.json"));
const fromMusicBrainz = (artists: Array<{ name: string; mbid: string; disambiguation?: string }>) =>
  artists.map((a) => ({ ...a, source: "musicbrainz" }));

const SIX_SERVICES = [
  "createSetlistPlaylist",
  "findArtistCandidates",
  "findMatch",
  "getSetlist",
  "getSetlistPage",
  "updateSetlistPlaylist",
];

// ---------------------------------------------------------------- AC-18

describe("findArtists — setlist.fm has Artists: unchanged, plus source (F1)", () => {
  it("AC-18: Arctic Monkeys → the 3 candidates plus source \"setlistfm\", and the autoPick with source; MusicBrainz 0 requests", async () => {
    const fakes = makeFakes({ setlistfm: [ok(loadSetlistFm("search-arctic-monkeys.json"))], musicbrainz: [radiohed()] });
    const result = await findArtists(buildServices(fakes), "Arctic Monkeys");
    expect(result).toStrictEqual({
      candidates: [
        { name: "Arctic Monkeys", mbid: ARCTIC_MONKEYS_MBID, source: "setlistfm" },
        { name: "Arctic Monkeys Tribute", mbid: "5b0c1a4e-2f0e-4f1a-9a77-1d2b3c4d5e6f", source: "setlistfm" },
        { name: "The Arctic Monkeys Experience", mbid: "7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f", source: "setlistfm" },
      ],
      autoPick: { name: "Arctic Monkeys", mbid: ARCTIC_MONKEYS_MBID, source: "setlistfm" },
    });
    expect(fakes.requests).toHaveLength(1);
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-18: Genesis → 3 candidates with source \"setlistfm\", no autoPick; MusicBrainz 0 requests", async () => {
    const fakes = makeFakes({ setlistfm: [ok(loadSetlistFm("search-genesis.json"))], musicbrainz: [radiohed()] });
    const result = await findArtists(buildServices(fakes), "Genesis");
    expect(result.candidates).toStrictEqual([
      { name: "Genesis", mbid: GENESIS_UK_MBID, disambiguation: "English rock band", source: "setlistfm" },
      { name: "Genesis", mbid: GENESIS_US_MBID, disambiguation: "US psychedelic rock band", source: "setlistfm" },
      { name: "Genesis Owusu", mbid: GENESIS_OWUSU_MBID, source: "setlistfm" },
    ]);
    expect(result.autoPick).toBeUndefined();
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-18: Bon → the first 10 (not 8) setlist.fm candidates, each with source \"setlistfm\"", async () => {
    const fakes = makeFakes({ setlistfm: [ok(loadSetlistFm("search-bon.json"))], musicbrainz: [radiohed()] });
    const result = await findArtists(buildServices(fakes), "Bon");
    const bon = loadSetlistFm<{ artist: Array<{ name: string; mbid: string; disambiguation?: string }> }>("search-bon.json");
    expect(bon.artist.length).toBeGreaterThan(10);
    expect(result.candidates).toStrictEqual(
      bon.artist.slice(0, 10).map((a) => ({
        name: a.name,
        mbid: a.mbid,
        ...(a.disambiguation ? { disambiguation: a.disambiguation } : {}),
        source: "setlistfm",
      })),
    );
    expect(result.autoPick).toBeUndefined();
    expect(fakes.mbRequests()).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-19

describe("findArtists — the MusicBrainz fallback on Search (B1, T1)", () => {
  it("AC-19: radiohed, setlist.fm 404 → the three MusicBrainz candidates with source \"musicbrainz\", no autoPick key", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    const result = await findArtists(buildServices(fakes), "radiohed");
    expect(result).toStrictEqual({ candidates: fromMusicBrainz(RADIOHED_ARTISTS) });
    expect("autoPick" in result).toBe(false);
    expect(fakes.requests.map((r) => r.parsed.hostname)).toEqual(["api.setlist.fm", "musicbrainz.org"]);
  });

  const sameAsSuggestions = [
    ["arctic monky", "search-arctic-monky.json", ARCTIC_MONKY_ARTISTS],
    ["ac/dc", "search-acdc.json", ACDC_ARTISTS],
    ["radiohed", "search-radiohed.json", RADIOHED_ARTISTS],
  ] as const;
  for (const [name, file, artists] of sameAsSuggestions) {
    it(`AC-19: ${name} → the candidates are exactly the suggestions suggestArtists gives for the same name`, async () => {
      const findFakes = makeFakes({ musicbrainz: [ok(loadMusicBrainz(file))] });
      const suggestFakes = makeFakes({ musicbrainz: [ok(loadMusicBrainz(file))] });
      const found = await findArtists(buildServices(findFakes), name);
      const suggested = await suggestArtists(buildServices(suggestFakes), name);
      expect(found).toStrictEqual({ candidates: fromMusicBrainz(artists) });
      expect(suggested).toStrictEqual({ suggestions: fromMusicBrainz(artists), fallback: "used" });
    });
  }

  it("AC-19: setlist.fm 200 with an empty list also falls back to MusicBrainz", async () => {
    const fakes = makeFakes({ setlistfm: [setlistFmEmpty], musicbrainz: [radiohed()] });
    const result = await findArtists(buildServices(fakes), "radiohed");
    expect(result.candidates).toStrictEqual(fromMusicBrainz(RADIOHED_ARTISTS));
  });

  it("AC-19: never an autoPick, even when one MusicBrainz hit is an exact normalised match (radiohead → Radiohead only)", async () => {
    const fakes = makeFakes({ musicbrainz: [ok(mbBody([{ id: RADIOHEAD_MBID, name: "Radiohead", score: 100, type: "Group" }]))] });
    const result = await findArtists(buildServices(fakes), "radiohead");
    expect(result).toStrictEqual({ candidates: [{ name: "Radiohead", mbid: RADIOHEAD_MBID, source: "musicbrainz" }] });
    expect("autoPick" in result).toBe(false);
  });

  it("AC-19: de-duplicated by mbid (letter case ignored) and at most 8, in MusicBrainz's order", async () => {
    const hits = [
      { id: RADIOHEAD_MBID, name: "Radiohead", score: 100 },
      { id: RADIOHEAD_MBID.toUpperCase(), name: "RADIOHEAD", score: 99 },
      ...Array.from({ length: 9 }, (_, i) => ({
        id: `a74b1b7f-71a5-4011-9441-${String(i).padStart(12, "0")}`,
        name: `Radiohead ${i}`,
        score: 90 - i,
      })),
    ];
    const fakes = makeFakes({ musicbrainz: [ok(mbBody(hits))] });
    const result = await findArtists(buildServices(fakes), "radiohed");
    expect(result.candidates.map((c) => c.name)).toEqual([
      "Radiohead",
      "Radiohead 0",
      "Radiohead 1",
      "Radiohead 2",
      "Radiohead 3",
      "Radiohead 4",
      "Radiohead 5",
      "Radiohead 6",
    ]);
  });

  it("AC-19: the hold-back is shared with suggestArtists: findArtists gets a 503 (retry-after: 2), the next suggestion waits at least 2000 ms", async () => {
    const fakes = makeFakes({ musicbrainz: [mbBusy("2"), radiohed()] });
    const services = buildServices(fakes);
    const err = await captureError(findArtists(services, "radiohed"));
    expect(err).toBeInstanceOf(ArtistNotFoundError);
    const result = await suggestArtists(services, "radiohed");
    expect(result).toStrictEqual({ suggestions: fromMusicBrainz(RADIOHED_ARTISTS), fallback: "used" });
    const [first, second] = fakes.mbRequests();
    expect(second!.at - first!.at).toBeGreaterThanOrEqual(2000);
  });

  it("AC-19: the throttle is shared: suggestArtists then findArtists → MusicBrainz requests at least 1100 ms apart", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed(), radiohed()] });
    const services = buildServices(fakes);
    await suggestArtists(services, "radiohed");
    await findArtists(services, "radiohed");
    const [first, second] = fakes.mbRequests();
    expect(first!.at).toBe(T0);
    expect(second!.at - first!.at).toBeGreaterThanOrEqual(1100);
  });
});

// ---------------------------------------------------------------- AC-20

describe("findArtists — no Artist found, as today (F1)", () => {
  /** The error is the one findArtists raises today with no fallback: same class, message and hint. */
  async function expectNotFound(err: unknown, typed: string) {
    expect(err).toBeInstanceOf(ArtistNotFoundError);
    expect(errorText(err)).toContain(typed);
    const today = await captureError(findArtists(buildServices(makeFakes(), { musicBrainz: null }), typed));
    expect(today).toBeInstanceOf(ArtistNotFoundError);
    const { message, hint } = err as ArtistNotFoundError;
    expect({ message, hint }).toStrictEqual({ message: (today as ArtistNotFoundError).message, hint: (today as ArtistNotFoundError).hint });
  }

  it("AC-20: Xyzzq Nonexistent, setlist.fm 404, MusicBrainz {\"artists\":[]} → \"Artist not found\" naming the typed name", async () => {
    const fakes = makeFakes({ musicbrainz: [ok(mbBody([]))] });
    const err = await captureError(findArtists(buildServices(fakes), "Xyzzq Nonexistent"));
    await expectNotFound(err, "Xyzzq Nonexistent");
    expect(fakes.mbRequests()).toHaveLength(1);
  });

  it("AC-20: MusicBrainz keeps no hit (all under 70) → \"Artist not found\"", async () => {
    const fakes = makeFakes({ musicbrainz: [ok(mbBody([{ id: RADIOHEAD_MBID, name: "Radiohead", score: 40 }]))] });
    await expectNotFound(await captureError(findArtists(buildServices(fakes), "radiohed")), "radiohed");
    expect(fakes.mbRequests()).toHaveLength(1);
  });

  const failures: Array<[string, Parameters<typeof makeFakes>[0]]> = [
    ["503", { musicbrainz: [mbBusy("1")] }],
    ["500", { musicbrainz: [json(500, { error: "Internal Server Error" })] }],
    ["a network error", { musicbrainz: [networkFailure] }],
    ["a body that is not JSON", { musicbrainz: [json(200, "<html>busy</html>")] }],
  ];
  for (const [label, opts] of failures) {
    it(`AC-20: radiohed, setlist.fm 404, MusicBrainz ${label} → "Artist not found" naming "radiohed" (no new error)`, async () => {
      const fakes = makeFakes(opts);
      await expectNotFound(await captureError(findArtists(buildServices(fakes), "radiohed")), "radiohed");
      expect(fakes.mbRequests()).toHaveLength(1);
    });
  }

  it("AC-20: radiohed, MusicBrainz not configured → \"Artist not found\", 0 MusicBrainz requests", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    await expectNotFound(await captureError(findArtists(buildServices(fakes, { musicBrainz: null }), "radiohed")), "radiohed");
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-20: Mø (2 characters) → \"Artist not found\", MusicBrainz not asked", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    await expectNotFound(await captureError(findArtists(buildServices(fakes), "Mø")), "Mø");
    expect(fakes.setlistFmRequests()).toHaveLength(1);
    expect(fakes.mbRequests()).toEqual([]);
  });

  for (const name of ["", "   ", "\t \n"]) {
    it(`AC-20: ${JSON.stringify(name)} → "Artist not found", 0 requests`, async () => {
      const fakes = makeFakes({ musicbrainz: [radiohed()] });
      const err = await captureError(findArtists(buildServices(fakes), name));
      expect(err).toBeInstanceOf(ArtistNotFoundError);
      expect(fakes.requests).toEqual([]);
    });
  }

  it("AC-20: setlist.fm 429 four times → the existing setlist.fm rate-limit error, MusicBrainz not asked", async () => {
    const limited = json(429, { code: 429, status: "Too Many Requests", message: "Too Many Requests" }, { "Retry-After": "1" });
    const fakes = makeFakes({ setlistfm: [limited, limited, limited, limited], musicbrainz: [radiohed()] });
    expect(await captureError(findArtists(buildServices(fakes), "Genesis"))).toBeInstanceOf(SetlistFmRateLimitError);
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-20: setlist.fm 500 → the existing setlist.fm request error, MusicBrainz not asked", async () => {
    const fakes = makeFakes({
      setlistfm: [json(500, { code: 500, status: "Internal Server Error", message: "Internal Server Error" })],
      musicbrainz: [radiohed()],
    });
    const err = await captureError(findArtists(buildServices(fakes), "Genesis"));
    expect(err).toBeInstanceOf(SetlistFmRequestError);
    expect((err as SetlistFmRequestError).status).toBe(500);
    expect(fakes.mbRequests()).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-10

describe("building the services with optional MusicBrainz config (X1)", () => {
  const base = (fakes: ReturnType<typeof makeFakes>) => ({
    fetch: fakes.fetch,
    sleep: fakes.sleep,
    now: fakes.now,
    settings: createMemorySettingsStore({ settings: { setlistfmApiKey: "sfm-test-key-0f3c9a" } }),
  });

  it("AC-10: without musicBrainz → exactly the six members, no MusicBrainz key at all", () => {
    const fakes = makeFakes();
    const services = createRunServices(base(fakes)) as unknown as Record<string, unknown>;
    expect(Object.keys(services).sort()).toEqual(SIX_SERVICES);
    expect("searchMusicBrainzArtists" in services).toBe(false);
  });

  it("AC-10: with musicBrainz { contact, appVersion } → seven members, the seventh the MusicBrainz Artist search", () => {
    const fakes = makeFakes();
    const services = createRunServices({ ...base(fakes), musicBrainz: MB_CONFIG }) as unknown as Record<string, unknown>;
    expect(Object.keys(services).sort()).toEqual([...SIX_SERVICES, "searchMusicBrainzArtists"].sort());
    expect(typeof services.searchMusicBrainzArtists).toBe("function");
  });

  const blank: Array<[string, { contact: string; appVersion: string }]> = [
    ["contact \"  \"", { contact: "  ", appVersion: "0.1.0" }],
    ["contact \"\"", { contact: "", appVersion: "0.1.0" }],
    ["appVersion \"\"", { contact: "https://example.org/playset", appVersion: "" }],
    ["appVersion \" \"", { contact: "https://example.org/playset", appVersion: " " }],
  ];
  for (const [label, config] of blank) {
    it(`AC-10: a blank ${label} → no MusicBrainz member (no key at all)`, () => {
      const fakes = makeFakes();
      const services = createRunServices({ ...base(fakes), musicBrainz: config }) as unknown as Record<string, unknown>;
      expect(Object.keys(services).sort()).toEqual(SIX_SERVICES);
    });
  }

  it("AC-10: building the services sends no request, with or without MusicBrainz", () => {
    const fakes = makeFakes();
    createRunServices(base(fakes));
    createRunServices({ ...base(fakes), musicBrainz: MB_CONFIG });
    expect(fakes.requests).toEqual([]);
  });

  it("AC-10: the services' MusicBrainz Artist search follows the client rules (query, User-Agent, kept hits)", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    const services = buildServices(fakes);
    const artists = await services.searchMusicBrainzArtists!("radiohed");
    expect(artists).toStrictEqual(RADIOHED_ARTISTS);
    const request = fakes.mbRequests()[0]!;
    expect(request.parsed.searchParams.get("query")).toBe("radiohed~");
    expect(request.headers.get("user-agent")).toBe("Playset/0.1.0 ( https://example.org/playset )");
  });
});

// ---------------------------------------------------------------- AC-21

describe("existing services and fakes still fit (X1)", () => {
  it("AC-21: a fake { findArtistCandidates } with no MusicBrainz member → suggestArtists gives [] and \"off\"; findArtists raises \"Artist not found\"", async () => {
    const fakes = makeFakes({ setlistfm: [json(404, { code: 404, status: "Not Found", message: "not found" })] });
    const real = buildServices(fakes, { musicBrainz: null });
    // a fake written before the fallback: only the setlist.fm Artist search, in its existing shape
    const fake = { findArtistCandidates: (name: string) => real.findArtistCandidates(name) } as unknown as RunServices;
    expect(await suggestArtists(fake, "radiohed")).toStrictEqual({ suggestions: [], fallback: "off" });
    expect(await captureError(findArtists(fake, "radiohed"))).toBeInstanceOf(ArtistNotFoundError);
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-21: the setlist.fm Artist search service keeps its shape: its candidates carry no source", async () => {
    const fakes = makeFakes({ setlistfm: [ok(loadSetlistFm("search-genesis.json"))] });
    const services = buildServices(fakes);
    const found = await services.findArtistCandidates("Genesis");
    expect(Object.keys(found)).toEqual(["candidates"]);
    expect(found.candidates.map((candidate) => Object.keys(candidate).sort())).toEqual([
      ["disambiguation", "mbid", "name"],
      ["disambiguation", "mbid", "name"],
      ["mbid", "name"],
    ]);
  });

  it("AC-21: a fake with setlist.fm Artists works for both steps and adds source \"setlistfm\"", async () => {
    const fakes = makeFakes({
      setlistfm: [ok(loadSetlistFm("search-genesis.json")), ok(loadSetlistFm("search-genesis.json"))],
    });
    const real = buildServices(fakes, { musicBrainz: null });
    const fake = { findArtistCandidates: (name: string) => real.findArtistCandidates(name) } as unknown as RunServices;
    const suggested = await suggestArtists(fake, "Genesis");
    const found = await findArtists(fake, "Genesis");
    expect(suggested.fallback).toBe("not-needed");
    expect(found.candidates).toStrictEqual(suggested.suggestions);
  });

  it("AC-21: the real services built without musicBrainz → suggestArtists \"off\" and findArtists \"Artist not found\" for radiohed", async () => {
    const fakes = makeFakes();
    const services = buildServices(fakes, { musicBrainz: null });
    expect(await suggestArtists(services, "radiohed")).toStrictEqual({ suggestions: [], fallback: "off" });
    expect(await captureError(findArtists(services, "radiohed"))).toBeInstanceOf(ArtistNotFoundError);
    expect(fakes.mbRequests()).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-22

describe("the core entry point (X1)", () => {
  it("AC-22: src/core/index.ts exports the value suggestArtists, and not the MusicBrainz client", () => {
    const names = Object.keys(core);
    expect(names).toContain("suggestArtists");
    expect(typeof (core as Record<string, unknown>).suggestArtists).toBe("function");
    expect(names.filter((n) => /musicbrainz/i.test(n))).toEqual([]);
  });

  it("AC-22: the types ArtistSuggestion and SuggestArtistsResult are exported (type-level)", () => {
    expectTypeOf<ArtistSuggestion["source"]>().toEqualTypeOf<"setlistfm" | "musicbrainz">();
    expectTypeOf<ArtistSuggestion>().toHaveProperty("name");
    expectTypeOf<ArtistSuggestion>().toHaveProperty("mbid");
    expectTypeOf<SuggestArtistsResult["fallback"]>().toEqualTypeOf<"not-needed" | "used" | "off" | "unavailable">();
    expectTypeOf<SuggestArtistsResult["suggestions"]>().toEqualTypeOf<ArtistSuggestion[]>();
  });
});
