// The suggest-Artists step on the real services the core builds (createRunServices) over a fake
// fetch that routes setlist.fm and MusicBrainz separately (no network): setlist.fm first, MusicBrainz
// as the typo fallback, each Artist suggestion marked with where it came from, MusicBrainz trouble
// never an error, and the step's cancel signal.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MissingSetlistFmApiKeyError,
  findArtists,
  RunCancelledError,
  SetlistFmRateLimitError,
  SetlistFmRequestError,
  suggestArtists,
} from "../../src/core/index.js";
import {
  ACDC_ARTISTS,
  ACDC_MBID,
  ARCTIC_MONKY_ARTISTS,
  MB_SEARCH_URL,
  RADIOHEAD_MBID,
  RADIOHED_ARTISTS,
  SETLISTFM_API_KEY,
  T0,
  buildServices,
  captureError,
  decodedQuery,
  deferred,
  hangUntilAborted,
  json,
  loadMusicBrainz,
  loadSetlistFm,
  makeFakes,
  mbBody,
  mbBusy,
  mbOkResponse,
  musicBrainzSearch,
  networkFailure,
  ok,
  setlistFmEmpty,
  setlistFmNotFound,
  setlistFmNotFoundResponse,
  setlistFmSearch,
  settle,
  type Answer,
} from "../musicbrainz/fixtures/fakes";

const ARCTIC_MONKEYS_MBID = "ada7a83c-e3e1-40f1-93f9-3e73dbfd2c7c";
const GENESIS_UK_MBID = "8e3fcd7d-bda1-4ca0-b987-b8528d2ee74e";
const GENESIS_US_MBID = "2f4b1c6e-7a8d-4e9f-b0a1-c2d3e4f5a6b7";
const GENESIS_OWUSU_MBID = "4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d";
const PEARL_JAM_MBID = "83b9cbe7-9857-49e2-ab8e-b57b01038103";
const PEARL_MBID = "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

const radiohed = () => ok(loadMusicBrainz("search-radiohed.json"));
const fromMusicBrainz = (artists: Array<{ name: string; mbid: string; disambiguation?: string }>) =>
  artists.map((a) => ({ ...a, source: "musicbrainz" }));
const RADIOHED_SUGGESTIONS = fromMusicBrainz(RADIOHED_ARTISTS);
const positive = (sleeps: number[]) => sleeps.filter((ms) => ms > 0);

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------- AC-11

describe("suggestArtists — an empty name (S2)", () => {
  for (const name of ["", "   ", "\t \n"]) {
    it(`AC-11: ${JSON.stringify(name)} → no suggestions, fallback "off", no request at all`, async () => {
      const fakes = makeFakes({ musicbrainz: [radiohed()] });
      const result = await suggestArtists(buildServices(fakes), name);
      expect(result).toStrictEqual({ suggestions: [], fallback: "off" });
      expect(fakes.requests).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------- AC-12

describe("suggestArtists — setlist.fm has Artists (S1)", () => {
  it("AC-12: Genesis → setlist.fm's 3 candidates in its order, source \"setlistfm\", fallback \"not-needed\", MusicBrainz never asked", async () => {
    const fakes = makeFakes({ setlistfm: [ok(loadSetlistFm("search-genesis.json"))] });
    const result = await suggestArtists(buildServices(fakes), "Genesis");
    expect(result).toStrictEqual({
      suggestions: [
        { name: "Genesis", mbid: GENESIS_UK_MBID, disambiguation: "English rock band", source: "setlistfm" },
        { name: "Genesis", mbid: GENESIS_US_MBID, disambiguation: "US psychedelic rock band", source: "setlistfm" },
        { name: "Genesis Owusu", mbid: GENESIS_OWUSU_MBID, source: "setlistfm" },
      ],
      fallback: "not-needed",
    });
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-12: sends exactly the one setlist.fm Artist search (trimmed, collapsed name, sort=relevance, p=1)", async () => {
    const fakes = makeFakes({ setlistfm: [ok(loadSetlistFm("search-genesis.json"))] });
    await suggestArtists(buildServices(fakes), "  Genesis ");
    expect(fakes.requests).toHaveLength(1);
    const search = fakes.requests[0]!;
    expect(search.method).toBe("GET");
    expect(search.parsed.origin + search.parsed.pathname).toBe("https://api.setlist.fm/rest/1.0/search/artists");
    expect(search.parsed.searchParams.get("artistName")).toBe("Genesis");
    expect(search.parsed.searchParams.get("sort")).toBe("relevance");
    expect(search.parsed.searchParams.get("p")).toBe("1");
    expect(search.headers.get("x-api-key")).toBe(SETLISTFM_API_KEY);
  });

  it("AC-12: Bon → only the first 8 of setlist.fm's candidates, in its order", async () => {
    const fakes = makeFakes({ setlistfm: [ok(loadSetlistFm("search-bon.json"))] });
    const result = await suggestArtists(buildServices(fakes), "Bon");
    const bon = loadSetlistFm<{ artist: Array<{ name: string; mbid: string; disambiguation?: string }> }>("search-bon.json");
    expect(result.fallback).toBe("not-needed");
    expect(result.suggestions).toStrictEqual(
      bon.artist.slice(0, 8).map((a) => ({
        name: a.name,
        mbid: a.mbid,
        ...(a.disambiguation ? { disambiguation: a.disambiguation } : {}),
        source: "setlistfm",
      })),
    );
    expect(result.suggestions.map((s) => s.name)).toEqual([
      "Bon Jovi",
      "Bon Iver",
      "Bon Entendeur",
      "Bon Scott",
      "Bonobo",
      "Bonnie Raitt",
      "Bon Voyage",
      "Bonnie Tyler",
    ]);
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-12: Arctic Monkeys → 3 suggestions, no disambiguation key where setlist.fm gave \"\", and no autoPick in the result", async () => {
    const fakes = makeFakes({ setlistfm: [ok(loadSetlistFm("search-arctic-monkeys.json"))] });
    const result = await suggestArtists(buildServices(fakes), "Arctic Monkeys");
    expect(Object.keys(result).sort()).toEqual(["fallback", "suggestions"]);
    expect(result.suggestions).toStrictEqual([
      { name: "Arctic Monkeys", mbid: ARCTIC_MONKEYS_MBID, source: "setlistfm" },
      { name: "Arctic Monkeys Tribute", mbid: "5b0c1a4e-2f0e-4f1a-9a77-1d2b3c4d5e6f", source: "setlistfm" },
      { name: "The Arctic Monkeys Experience", mbid: "7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f", source: "setlistfm" },
    ]);
    expect("disambiguation" in result.suggestions[0]!).toBe(false);
    expect(result.fallback).toBe("not-needed");
  });

  it("AC-12: Pearl → an empty mbid and a duplicate mbid in other letter case are dropped, the first is kept", async () => {
    const fakes = makeFakes({
      setlistfm: [
        ok(
          setlistFmSearch([
            { name: "Pearl Jam", mbid: PEARL_JAM_MBID },
            { name: "Pearl Jam Tribute", mbid: "" },
            { name: "PEARL JAM", mbid: PEARL_JAM_MBID.toUpperCase() },
            { name: "Pearl", mbid: PEARL_MBID },
          ]),
        ),
      ],
    });
    const result = await suggestArtists(buildServices(fakes), "Pearl");
    expect(result).toStrictEqual({
      suggestions: [
        { name: "Pearl Jam", mbid: PEARL_JAM_MBID, source: "setlistfm" },
        { name: "Pearl", mbid: PEARL_MBID, source: "setlistfm" },
      ],
      fallback: "not-needed",
    });
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-12: the 8 kept are counted after dropping (10 candidates, 2 without mbid → the 8 others)", async () => {
    const artists = Array.from({ length: 10 }, (_, i) => ({
      name: `Bon ${i}`,
      mbid: i === 1 || i === 3 ? "" : `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    }));
    const fakes = makeFakes({ setlistfm: [ok(setlistFmSearch(artists))] });
    const result = await suggestArtists(buildServices(fakes), "Bon");
    expect(result.suggestions.map((s) => s.name)).toEqual(["Bon 0", "Bon 2", "Bon 4", "Bon 5", "Bon 6", "Bon 7", "Bon 8", "Bon 9"]);
  });

  it("AC-12: Zz → setlist.fm's only candidate has an empty mbid → no suggestions, still \"not-needed\", MusicBrainz never asked", async () => {
    const fakes = makeFakes({ setlistfm: [ok(setlistFmSearch([{ name: "ZZ Tribute", mbid: "" }]))] });
    const result = await suggestArtists(buildServices(fakes), "Zz");
    expect(result).toStrictEqual({ suggestions: [], fallback: "not-needed" });
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-12: ac/dc found on setlist.fm → one suggestion from setlist.fm, no MusicBrainz request", async () => {
    const fakes = makeFakes({ setlistfm: [ok(setlistFmSearch([{ name: "AC/DC", mbid: ACDC_MBID }]))] });
    const result = await suggestArtists(buildServices(fakes), "ac/dc");
    expect(result).toStrictEqual({
      suggestions: [{ name: "AC/DC", mbid: ACDC_MBID, source: "setlistfm" }],
      fallback: "not-needed",
    });
    expect(fakes.mbRequests()).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-13

describe("suggestArtists — the MusicBrainz fallback (B1, B2, S2)", () => {
  it("AC-13: radiohed, setlist.fm 404 → MusicBrainz's three kept hits, source \"musicbrainz\", fallback \"used\"", async () => {
    const fakes = makeFakes({ setlistfm: [setlistFmNotFound], musicbrainz: [radiohed()] });
    const result = await suggestArtists(buildServices(fakes), "radiohed");
    expect(result).toStrictEqual({
      suggestions: [
        { name: "Radiohead", mbid: RADIOHEAD_MBID, source: "musicbrainz" },
        { name: "Yannis RockRadioHermes", mbid: "3f1d2c4b-5a6e-4f70-8a9b-0c1d2e3f4a5b", source: "musicbrainz" },
        {
          name: "radiohead 3",
          mbid: "7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b",
          disambiguation: "Radiohead tribute band",
          source: "musicbrainz",
        },
      ],
      fallback: "used",
    });
    const text = JSON.stringify(result);
    for (const noise of ["tags", "country", "type", "score", "sort-name"]) expect(text).not.toContain(noise);
  });

  it("AC-13: requests are the setlist.fm search, then exactly one MusicBrainz search for the typed name", async () => {
    const fakes = makeFakes({ setlistfm: [setlistFmNotFound], musicbrainz: [radiohed()] });
    await suggestArtists(buildServices(fakes), "radiohed");
    expect(fakes.requests.map((r) => r.parsed.hostname)).toEqual(["api.setlist.fm", "musicbrainz.org"]);
    const mb = fakes.mbRequests()[0]!;
    expect(mb.parsed.origin + mb.parsed.pathname).toBe(MB_SEARCH_URL);
    expect(decodedQuery(mb)).toBe("radiohed~");
    expect(mb.headers.get("user-agent")).toBe("Playset/0.1.0 ( https://example.org/playset )");
    expect(mb.headers.has("x-api-key")).toBe(false);
  });

  it("AC-13: setlist.fm 200 with an empty artist list also counts as \"has none\" → B1's result", async () => {
    const fakes = makeFakes({ setlistfm: [setlistFmEmpty], musicbrainz: [radiohed()] });
    const result = await suggestArtists(buildServices(fakes), "radiohed");
    expect(result).toStrictEqual({ suggestions: RADIOHED_SUGGESTIONS, fallback: "used" });
    expect(fakes.requests).toHaveLength(2);
  });

  it("AC-13: setlist.fm 200 with no artist list at all also counts as \"has none\"", async () => {
    const fakes = makeFakes({
      setlistfm: [ok({ type: "artists", itemsPerPage: 30, page: 1, total: 0 })],
      musicbrainz: [radiohed()],
    });
    const result = await suggestArtists(buildServices(fakes), "radiohed");
    expect(result).toStrictEqual({ suggestions: RADIOHED_SUGGESTIONS, fallback: "used" });
  });

  it("AC-13: arctic monky → 4 MusicBrainz suggestions in order (Thelonious Monk dropped), query \"arctic~ monky~\"", async () => {
    const fakes = makeFakes({ musicbrainz: [ok(loadMusicBrainz("search-arctic-monky.json"))] });
    const result = await suggestArtists(buildServices(fakes), "arctic monky");
    expect(result).toStrictEqual({ suggestions: fromMusicBrainz(ARCTIC_MONKY_ARTISTS), fallback: "used" });
    expect(decodedQuery(fakes.mbRequests()[0]!)).toBe("arctic~ monky~");
  });

  it("AC-13: ac/dc with setlist.fm 404 → MusicBrainz asked with \"ac\\/dc~\", 2 suggestions", async () => {
    const fakes = makeFakes({ musicbrainz: [ok(loadMusicBrainz("search-acdc.json"))] });
    const result = await suggestArtists(buildServices(fakes), "ac/dc");
    expect(result).toStrictEqual({ suggestions: fromMusicBrainz(ACDC_ARTISTS), fallback: "used" });
    expect(decodedQuery(fakes.mbRequests()[0]!)).toBe("ac\\/dc~");
  });

  it("AC-13: the typed name's whitespace is trimmed and collapsed before the query is built (\"  Arctic   Monky \")", async () => {
    const fakes = makeFakes({ musicbrainz: [ok(loadMusicBrainz("search-arctic-monky.json"))] });
    await suggestArtists(buildServices(fakes), "  Arctic \t  Monky ");
    expect(decodedQuery(fakes.mbRequests()[0]!)).toBe("Arctic~ Monky~");
    expect(fakes.setlistFmRequests()[0]!.parsed.searchParams.get("artistName")).toBe("Arctic Monky");
  });

  it("AC-13: \" a  b \" (typed \"a b\", 3 characters) → MusicBrainz is asked with \"a b\"; an empty list gives [] and \"used\"", async () => {
    const fakes = makeFakes({ musicbrainz: [ok(mbBody([]))] });
    const result = await suggestArtists(buildServices(fakes), " a  b ");
    expect(result).toStrictEqual({ suggestions: [], fallback: "used" });
    expect(fakes.setlistFmRequests()).toHaveLength(1);
    expect(fakes.mbRequests()).toHaveLength(1);
    expect(decodedQuery(fakes.mbRequests()[0]!)).toBe("a b");
  });

  it("AC-13: a hit whose mbid equals an earlier one's (letter case ignored) is dropped; the first is kept", async () => {
    const fakes = makeFakes({
      musicbrainz: [
        ok(
          mbBody([
            { id: RADIOHEAD_MBID, name: "Radiohead", score: 100 },
            { id: RADIOHEAD_MBID.toUpperCase(), name: "RADIOHEAD", score: 95 },
            { id: "7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b", name: "radiohead 3", score: 73 },
          ]),
        ),
      ],
    });
    const result = await suggestArtists(buildServices(fakes), "radiohed");
    expect(result.suggestions).toStrictEqual([
      { name: "Radiohead", mbid: RADIOHEAD_MBID, source: "musicbrainz" },
      { name: "radiohead 3", mbid: "7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b", source: "musicbrainz" },
    ]);
  });

  it("AC-13: at most 8 MusicBrainz suggestions are kept, in MusicBrainz's order", async () => {
    const hits = Array.from({ length: 10 }, (_, i) => ({
      id: `a74b1b7f-71a5-4011-9441-${String(i).padStart(12, "0")}`,
      name: `Radiohead ${i}`,
      score: 100 - i,
    }));
    const fakes = makeFakes({ musicbrainz: [ok(mbBody(hits))] });
    const result = await suggestArtists(buildServices(fakes), "radiohed");
    expect(result.suggestions.map((s) => s.name)).toEqual(hits.slice(0, 8).map((h) => h.name));
    expect(result.fallback).toBe("used");
  });

  it("AC-13: two unreadable hits (score as text, empty name) are skipped → [] and \"used\", 1 MusicBrainz request", async () => {
    const fakes = makeFakes({
      musicbrainz: [
        ok(
          mbBody([
            { score: "100", id: RADIOHEAD_MBID, name: "Radiohead" },
            { score: 100, id: "7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b", name: "" },
          ]),
        ),
      ],
    });
    const result = await suggestArtists(buildServices(fakes), "radiohed");
    expect(result).toStrictEqual({ suggestions: [], fallback: "used" });
    expect(fakes.mbRequests()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- AC-14

describe("suggestArtists — the fallback is off (S2)", () => {
  it("AC-14: U2 (2 characters), setlist.fm 404 → [] and \"off\"; setlist.fm 1 request, MusicBrainz 0", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    const result = await suggestArtists(buildServices(fakes), "U2");
    expect(result).toStrictEqual({ suggestions: [], fallback: "off" });
    expect(fakes.setlistFmRequests()).toHaveLength(1);
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-14: the length is counted in Unicode characters: \"Mø\" is 2 → off", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    expect(await suggestArtists(buildServices(fakes), "Mø")).toStrictEqual({ suggestions: [], fallback: "off" });
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-14: services built without musicBrainz → [] and \"off\", nothing sent to musicbrainz.org", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    const result = await suggestArtists(buildServices(fakes, { musicBrainz: null }), "radiohed");
    expect(result).toStrictEqual({ suggestions: [], fallback: "off" });
    expect(fakes.setlistFmRequests()).toHaveLength(1);
    expect(fakes.mbRequests()).toEqual([]);
  });

  const blankConfigs: Array<[string, { contact: string; appVersion: string }]> = [
    ["a blank contact", { contact: "  ", appVersion: "0.1.0" }],
    ["an empty contact", { contact: "", appVersion: "0.1.0" }],
    ["a blank app version", { contact: "https://example.org/playset", appVersion: " \t" }],
  ];
  for (const [label, config] of blankConfigs) {
    it(`AC-14: musicBrainz with ${label} → [] and "off", nothing sent to musicbrainz.org`, async () => {
      const fakes = makeFakes({ musicbrainz: [radiohed()] });
      const result = await suggestArtists(buildServices(fakes, { musicBrainz: config }), "radiohed");
      expect(result).toStrictEqual({ suggestions: [], fallback: "off" });
      expect(fakes.mbRequests()).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------- AC-15

describe("suggestArtists — MusicBrainz unavailable (S2, T2)", () => {
  const failures: Array<[string, Answer]> = [
    ["busy (503, retry-after: 1)", mbBusy("1")],
    ["HTTP 500", json(500, { error: "Internal Server Error" })],
    ["HTTP 429", json(429, { error: "Too Many Requests" }, { "retry-after": "1" })],
    ["a network error (ECONNRESET)", networkFailure],
    ["a 200 body that is not JSON (<html>busy</html>)", json(200, "<html>busy</html>")],
    ["a 200 body with artists \"none\"", ok({ artists: "none" })],
  ];
  for (const [label, answer] of failures) {
    it(`AC-15: ${label} → { suggestions: [], fallback: "unavailable" }, no error, 1 MusicBrainz request`, async () => {
      const fakes = makeFakes({ musicbrainz: [answer] });
      const result = await suggestArtists(buildServices(fakes), "radiohed");
      expect(result).toStrictEqual({ suggestions: [], fallback: "unavailable" });
      expect(fakes.mbRequests()).toHaveLength(1);
    });
  }

  it("AC-15: a busy answer gives \"unavailable\" at once (no sleep for the 503)", async () => {
    const fakes = makeFakes({ musicbrainz: [mbBusy("1")] });
    await suggestArtists(buildServices(fakes), "radiohed");
    expect(positive(fakes.sleeps)).toEqual([]);
  });

  it("AC-15: a busy answer still holds back the next MusicBrainz request (retry-after: 2 → next at least 2000 ms later)", async () => {
    const fakes = makeFakes({ musicbrainz: [mbBusy("2"), radiohed()] });
    const services = buildServices(fakes);
    expect(await suggestArtists(services, "radiohed")).toStrictEqual({ suggestions: [], fallback: "unavailable" });
    expect(await suggestArtists(services, "radiohead")).toStrictEqual({ suggestions: RADIOHED_SUGGESTIONS, fallback: "used" });
    const [first, second] = fakes.mbRequests();
    expect(second!.at - first!.at).toBeGreaterThanOrEqual(2000);
  });

  it("AC-15: a MusicBrainz request that does not answer in 3 s → \"unavailable\" after 3000 ms, its signal aborted; unsettled at 2999 ms", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date"] });
    const fakes = makeFakes({ clock: "timers", musicbrainz: [hangUntilAborted] });
    const step = suggestArtists(buildServices(fakes), "radiohed");
    step.catch(() => {});
    await vi.advanceTimersByTimeAsync(2999);
    expect((await settle(step)).settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await step).toStrictEqual({ suggestions: [], fallback: "unavailable" });
    expect(fakes.mbRequests()[0]!.signal?.aborted).toBe(true);
  });

  it("AC-15: after a 503 with retry-after: 10 the next step gives \"unavailable\" by the timeout and sends no MusicBrainz request", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date"] });
    const fakes = makeFakes({ clock: "timers", musicbrainz: [mbBusy("10"), radiohed()] });
    const services = buildServices(fakes);
    expect(await suggestArtists(services, "radiohed")).toStrictEqual({ suggestions: [], fallback: "unavailable" });
    const step = suggestArtists(services, "radiohed");
    step.catch(() => {});
    await vi.advanceTimersByTimeAsync(3600);
    expect(await step).toStrictEqual({ suggestions: [], fallback: "unavailable" });
    await vi.advanceTimersByTimeAsync(20000);
    expect(fakes.mbRequests()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- AC-16

describe("suggestArtists — setlist.fm failures pass through (S2)", () => {
  it("AC-16: setlist.fm 429 four times → the existing setlist.fm rate-limit error; 4 setlist.fm requests, MusicBrainz 0", async () => {
    const limited = json(429, { code: 429, status: "Too Many Requests", message: "Too Many Requests" }, { "Retry-After": "1" });
    const fakes = makeFakes({ setlistfm: [limited, limited, limited, limited], musicbrainz: [radiohed()] });
    const err = await captureError(suggestArtists(buildServices(fakes), "Genesis"));
    expect(err).toBeInstanceOf(SetlistFmRateLimitError);
    expect(fakes.setlistFmRequests()).toHaveLength(4);
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-16: setlist.fm 500 → the existing setlist.fm request error naming 500; MusicBrainz 0", async () => {
    const fakes = makeFakes({
      setlistfm: [json(500, { code: 500, status: "Internal Server Error", message: "Internal Server Error" })],
      musicbrainz: [radiohed()],
    });
    const err = await captureError(suggestArtists(buildServices(fakes), "Genesis"));
    expect(err).toBeInstanceOf(SetlistFmRequestError);
    expect((err as SetlistFmRequestError).status).toBe(500);
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-16: a setlist.fm network error → the existing setlist.fm request error; MusicBrainz 0", async () => {
    const fakes = makeFakes({ setlistfm: [networkFailure], musicbrainz: [radiohed()] });
    const err = await captureError(suggestArtists(buildServices(fakes), "Genesis"));
    expect(err).toBeInstanceOf(SetlistFmRequestError);
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-16: no setlist.fm key in the settings store → the existing missing-key error, no request", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    const err = await captureError(suggestArtists(buildServices(fakes, { apiKey: null }), "Genesis"));
    expect(err).toBeInstanceOf(MissingSetlistFmApiKeyError);
    expect(fakes.requests).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-17

describe("suggestArtists — cancellation (T2)", () => {
  it("AC-17: a signal already aborted → RunCancelledError, 0 requests (setlist.fm and MusicBrainz)", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    const controller = new AbortController();
    controller.abort();
    const err = await captureError(suggestArtists(buildServices(fakes), "radiohed", { signal: controller.signal }));
    expect(err).toBeInstanceOf(RunCancelledError);
    expect(fakes.requests).toEqual([]);
  });

  it("AC-17: aborted while the setlist.fm search is in flight → RunCancelledError at once; the late 404 is ignored; 0 MusicBrainz requests", async () => {
    const pending = deferred();
    const fakes = makeFakes({ setlistfm: [pending.answer], musicbrainz: [radiohed()] });
    const controller = new AbortController();
    const step = suggestArtists(buildServices(fakes), "radiohed", { signal: controller.signal });
    const outcome = captureError(step);
    expect((await settle(step)).settled).toBe(false);
    expect(fakes.setlistFmRequests()).toHaveLength(1);
    controller.abort();
    expect((await settle(step)).settled).toBe(true);
    expect(await outcome).toBeInstanceOf(RunCancelledError);
    pending.release(setlistFmNotFoundResponse());
    await settle(Promise.resolve());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fakes.mbRequests()).toEqual([]);
  });

  it("AC-17: aborted at 500 ms while the MusicBrainz request is in flight → RunCancelledError (not \"unavailable\"); its signal aborted; no further request", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date"] });
    const fakes = makeFakes({ clock: "timers", musicbrainz: [hangUntilAborted, radiohed()] });
    const controller = new AbortController();
    const step = suggestArtists(buildServices(fakes), "radiohed", { signal: controller.signal });
    const outcome = captureError(step);
    await vi.advanceTimersByTimeAsync(500);
    expect(fakes.mbRequests()).toHaveLength(1);
    controller.abort();
    expect((await settle(step)).settled).toBe(true);
    expect(await outcome).toBeInstanceOf(RunCancelledError);
    expect(fakes.mbRequests()[0]!.signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fakes.requests).toHaveLength(2);
  });

  it("AC-17: a late MusicBrainz answer after the abort is ignored", async () => {
    const pending = deferred();
    const fakes = makeFakes({ musicbrainz: [pending.answer] });
    const controller = new AbortController();
    const step = suggestArtists(buildServices(fakes), "radiohed", { signal: controller.signal });
    const outcome = captureError(step);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fakes.mbRequests()).toHaveLength(1);
    controller.abort();
    expect(await outcome).toBeInstanceOf(RunCancelledError);
    pending.release(mbOkResponse(loadMusicBrainz("search-radiohed.json")));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fakes.requests).toHaveLength(2);
  });

  it("AC-17: aborted while a MusicBrainz request waits for its turn → RunCancelledError at once; that request is never sent", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date"] });
    const fakes = makeFakes({ clock: "timers", musicbrainz: [mbBusy("2"), radiohed()] });
    const services = buildServices(fakes);
    expect(await suggestArtists(services, "radiohed")).toStrictEqual({ suggestions: [], fallback: "unavailable" });
    const controller = new AbortController();
    const step = suggestArtists(services, "radiohead", { signal: controller.signal });
    const outcome = captureError(step);
    // the setlist.fm search (500 ms throttle) is done; the MusicBrainz request is held back until 2000 ms
    await vi.advanceTimersByTimeAsync(1000);
    expect(fakes.mbRequests()).toHaveLength(1);
    controller.abort();
    expect((await settle(step)).settled).toBe(true);
    expect(await outcome).toBeInstanceOf(RunCancelledError);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fakes.mbRequests()).toHaveLength(1);
  });

  it("AC-17: with a signal that never aborts, the step runs to the end", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    const controller = new AbortController();
    const result = await suggestArtists(buildServices(fakes), "radiohed", { signal: controller.signal });
    expect(result).toStrictEqual({ suggestions: RADIOHED_SUGGESTIONS, fallback: "used" });
  });
});

// ---------------------------------------------------------------- AC-4, AC-5 through the services

describe("one MusicBrainz throttle and hold-back per services object (T1)", () => {
  it("AC-4: suggest radiohed, suggest radiohe, find radiohed → MusicBrainz starts at T0, then at least 1100 ms apart each", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed(), radiohed(), radiohed()] });
    const services = buildServices(fakes);
    await suggestArtists(services, "radiohed");
    await suggestArtists(services, "radiohe");
    await findArtists(services, "radiohed");
    const starts = fakes.mbRequests().map((r) => r.at - T0);
    expect(starts).toHaveLength(3);
    expect(starts[0]).toBe(0);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(1100);
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(1100);
  });

  it("AC-4: concurrent suggestion calls from different callers share the throttle", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed(), radiohed(), radiohed()] });
    const services = buildServices(fakes);
    await Promise.all([
      suggestArtists(services, "radiohed"),
      suggestArtists(services, "radiohe"),
      suggestArtists(services, "radiohead"),
    ]);
    const starts = fakes.mbRequests().map((r) => r.at - T0).sort((a, b) => a - b);
    expect(starts).toHaveLength(3);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(1100);
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(1100);
  });

  it("AC-4: setlist.fm requests never wait for MusicBrainz's throttle (setlist.fm spaced by its own 500 ms only)", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed(), radiohed()] });
    const services = buildServices(fakes);
    await musicBrainzSearch(services)("radiohed");
    await musicBrainzSearch(services)("radiohead");
    const afterMusicBrainz = fakes.now();
    const sleptBefore = fakes.sleeps.reduce((a, b) => a + b, 0);
    fakes.enqueueSetlistFm(ok(loadSetlistFm("search-genesis.json")));
    await services.findArtistCandidates("Genesis");
    const setlistFm = fakes.setlistFmRequests()[0]!;
    expect(setlistFm.at).toBe(afterMusicBrainz);
    expect(fakes.sleeps.reduce((a, b) => a + b, 0)).toBe(sleptBefore);
  });

  it("AC-4: a MusicBrainz request right after a setlist.fm request is not delayed by setlist.fm's throttle", async () => {
    const fakes = makeFakes({ setlistfm: [ok(loadSetlistFm("search-genesis.json"))], musicbrainz: [radiohed()] });
    const services = buildServices(fakes);
    await services.findArtistCandidates("Genesis");
    await musicBrainzSearch(services)("radiohed");
    expect(fakes.mbRequests()[0]!.at).toBe(T0);
    expect(positive(fakes.sleeps)).toEqual([]);
  });

  const holdBacks: Array<[string, string | null, number]> = [
    ["retry-after: 2", "2", 2000],
    ["no retry-after (the 1100 ms throttle wins over the 1 s default)", null, 1100],
    ["retry-after: 1.5", "1.5", 1500],
  ];
  for (const [label, retryAfter, atLeast] of holdBacks) {
    it(`AC-5: 503 with ${label}, then 200 → the second MusicBrainz request starts at least ${atLeast} ms after the first`, async () => {
      const fakes = makeFakes({ musicbrainz: [mbBusy(retryAfter), radiohed()] });
      const services = buildServices(fakes);
      expect(await suggestArtists(services, "radiohed")).toStrictEqual({ suggestions: [], fallback: "unavailable" });
      expect(await suggestArtists(services, "radiohead")).toStrictEqual({ suggestions: RADIOHED_SUGGESTIONS, fallback: "used" });
      const [first, second] = fakes.mbRequests();
      expect(second!.at - first!.at).toBeGreaterThanOrEqual(atLeast);
    });
  }

  it("AC-10: two services objects over one fetch and clock have separate throttles (the second's first request is not delayed)", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed(), radiohed()] });
    const servicesA = buildServices(fakes);
    const servicesB = buildServices(fakes);
    await musicBrainzSearch(servicesA)("radiohed");
    await musicBrainzSearch(servicesB)("radiohed");
    expect(fakes.mbRequests().map((r) => r.at - T0)).toEqual([0, 0]);
    expect(positive(fakes.sleeps)).toEqual([]);
  });

  it("AC-10: a busy answer to one services object does not hold back another's request over the same fetch and clock", async () => {
    const fakes = makeFakes({ musicbrainz: [mbBusy("10"), radiohed()] });
    const servicesA = buildServices(fakes);
    const servicesB = buildServices(fakes);
    expect(await suggestArtists(servicesA, "radiohed")).toStrictEqual({ suggestions: [], fallback: "unavailable" });
    const busyAt = fakes.mbRequests()[0]!.at;
    expect(await suggestArtists(servicesB, "radiohead")).toStrictEqual({ suggestions: RADIOHED_SUGGESTIONS, fallback: "used" });
    // servicesB has its own throttles and hold-back, so nothing is waited for: its request starts with no time passed
    expect(fakes.mbRequests()[1]!.at).toBe(busyAt);
    expect(positive(fakes.sleeps)).toEqual([]);
  });
});
