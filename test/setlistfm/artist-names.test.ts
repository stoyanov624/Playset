// The Artist-name rule and the Artist search, through the find-Artists step the web calls, on the
// real services the core builds (createRunServices) over a scripted fake fetch. No network.
// Ported from the chooser-based Artist lookup tests (PRD 0005 AC-12 to AC-16, with PRD 0010's "+"),
// keeping their examples: what the web sees is `autoPick` and the candidate list.
import { describe, expect, it } from "vitest";
import { findArtists, listSetlists } from "../../src/core/run/index.js";
import {
  ArtistNotFoundError,
  MissingSetlistFmApiKeyError,
  SetlistFmRateLimitError,
  SetlistFmRequestError,
} from "../../src/core/setlistfm";
import {
  API_KEY,
  ARCTIC_MONKEYS_MBID,
  GENESIS_OWUSU_MBID,
  GENESIS_UK_MBID,
  GENESIS_US_MBID,
  T0,
  captureError,
  emptySetlistsPage,
  loadFixture,
  loadFixtureA,
  makeClient,
  makeFakes,
  notFound,
  ok,
  paths,
  serverError,
  serviceUnavailable,
  tooManyRequests,
} from "./helpers";

const SEARCH_PATH = "/rest/1.0/search/artists";
const RETRY_TIMES = [0, 1000, 2000];
const TRIBUTE_MBID = "6c3b9f2e-1a4d-4e8b-9f0a-2b3c4d5e6f70";
const EXACT_MBID = "0f1e2d3c-4b5a-4968-8776-655443322110";
const BEYONCE_MBID = "859d0860-d480-4efd-970c-c05d5f1776b8";
const SIMON_MBID = "5d02f264-e225-41ff-83f7-d9b1f0b1874a";
const FLORENCE_MBID = "5fee3020-513b-48c2-b1f7-4681b01db0c6";
const BEATLES_MBID = "b10bbbfc-cf9e-42e0-be17-e2c3e1d2600d";

/** A one-page Artist search response with the given Artists (mbids derived from the index unless given). */
function searchResponse(artists: Array<{ name: string; mbid?: string; disambiguation?: string }>) {
  return {
    type: "artists",
    itemsPerPage: 30,
    page: 1,
    total: artists.length,
    artist: artists.map((a, i) => ({
      mbid: a.mbid ?? `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      name: a.name,
      sortName: a.name,
      ...(a.disambiguation === undefined ? {} : { disambiguation: a.disambiguation }),
      url: `https://www.setlist.fm/setlists/artist-${i}.html`,
    })),
  };
}

/** Message, hint and the whole cause chain, joined: everything a front-end could show. */
function errorText(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; current !== undefined && current !== null && depth < 10; depth++) {
    if (current instanceof Error) {
      const hint = (current as { hint?: unknown }).hint;
      parts.push(current.name, current.message, typeof hint === "string" ? hint : "", String(current), current.stack ?? "");
      current = (current as { cause?: unknown }).cause;
    } else {
      parts.push(String(current));
      break;
    }
  }
  return parts.join("\n");
}

// ---------------------------------------------------------------- AC-1 (N1)

describe("Artist-name normalisation through the find-Artists step (N1)", () => {
  const cases: Array<[typed: string, setlistFmName: string, exact: boolean]> = [
    ["arctic monkeys", "Arctic Monkeys", true],
    ["  Arctic   Monkeys ", "Arctic Monkeys", true],
    ["Arctic\tMonkeys", "Arctic Monkeys", true],
    ["beyonce", "Beyoncé", true],
    ["motorhead", "Motörhead", true],
    ["sigur ros", "Sigur Rós", true],
    ["Simon and Garfunkel", "Simon & Garfunkel", true],
    ["Simon&Garfunkel", "Simon & Garfunkel", true],
    ["Florence and the Machine", "Florence + the Machine", true],
    ["Florence & the Machine", "Florence + the Machine", true],
    ["florence and the machine", "Florence + the Machine", true],
    ["Florence+the Machine", "Florence + the Machine", true],
    ["Florence+the Machine", "Florence and the Machine", true],
    ["Florence+the Machine", "Florence & the Machine", true],
    ["Florence +the Machine", "Florence & the Machine", true],
    ["  Florence   +   the  Machine ", "Florence and the Machine", true],
    ["C and C Music Factory", "C+C Music Factory", true],
    ["The Beatles", "The Beatles", true],
    // "+" becomes "and"; it is not dropped
    ["Florence the Machine", "Florence + the Machine", false],
    ["Florence Machine", "Florence + the Machine", false],
    ["Arctic Monkey", "Arctic Monkeys", false],
    // every other punctuation mark and a leading "The" are kept
    ["Beatles", "The Beatles", false],
    ["AC DC", "AC/DC", false],
    ["Guns N Roses", "Guns N' Roses", false],
    ["Panic at the Disco", "Panic! at the Disco", false],
    ["Mr Big", "Mr. Big", false],
  ];

  /** Runs the find-Artists step for `typed` on a search that answers `found`, then `<found> Tribute`. */
  async function autoPickFor(typed: string, found: string) {
    const fakes = makeFakes([
      ok(searchResponse([{ name: found, mbid: EXACT_MBID }, { name: `${found} Tribute`, mbid: TRIBUTE_MBID }])),
    ]);
    const result = await findArtists(makeClient(fakes), typed);
    expect(fakes.requests).toHaveLength(1);
    expect(result.candidates.map((c) => c.mbid)).toEqual([EXACT_MBID, TRIBUTE_MBID]);
    return result.autoPick;
  }

  for (const [a, b, exact] of cases) {
    it(`AC-1: typing ${JSON.stringify(a)} with setlist.fm's ${JSON.stringify(b)} is ${exact ? "" : "not "}an exact match (autoPick ${exact ? "is" : "is not"} it)`, async () => {
      const autoPick = await autoPickFor(a, b);
      if (exact) expect(autoPick?.mbid).toBe(EXACT_MBID);
      else expect(autoPick).toBeUndefined();
    });

    it(`AC-1: swapped — typing ${JSON.stringify(b)} with setlist.fm's ${JSON.stringify(a)} gives the same answer (${exact ? "exact" : "not exact"})`, async () => {
      const autoPick = await autoPickFor(b, a);
      if (exact) expect(autoPick?.mbid).toBe(EXACT_MBID);
      else expect(autoPick).toBeUndefined();
    });
  }
});

// ---------------------------------------------------------------- AC-2 (N2)

const ARCTIC_MONKEYS_CANDIDATES = [
  { name: "Arctic Monkeys", mbid: ARCTIC_MONKEYS_MBID, source: "setlistfm" },
  { name: "Arctic Monkeys Tribute", mbid: "5b0c1a4e-2f0e-4f1a-9a77-1d2b3c4d5e6f", source: "setlistfm" },
  { name: "The Arctic Monkeys Experience", mbid: "7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f", source: "setlistfm" },
];

describe("autoPick only on exactly one exact normalised match (N2)", () => {
  it("AC-2: beyonce → the accent-folded exact match Beyoncé is the autoPick, with its name, mbid and disambiguation", async () => {
    const fakes = makeFakes([
      ok(
        searchResponse([
          { name: "Beyoncé", mbid: BEYONCE_MBID, disambiguation: "American singer" },
          { name: "Beyoncé Tribute Band" },
        ]),
      ),
    ]);
    const result = await findArtists(makeClient(fakes), "beyonce");
    expect(result.autoPick).toStrictEqual({ name: "Beyoncé", mbid: BEYONCE_MBID, disambiguation: "American singer", source: "setlistfm" });
    expect(result.candidates.map((c) => c.name)).toEqual(["Beyoncé", "Beyoncé Tribute Band"]);
  });

  it("AC-2: Arctic Monkeys → the one exact match among similar names is the autoPick, with no disambiguation key", async () => {
    const fakes = makeFakes([ok(loadFixture("search-arctic-monkeys.json"))]);
    const result = await findArtists(makeClient(fakes), "Arctic Monkeys");
    expect(result.autoPick).toStrictEqual({ name: "Arctic Monkeys", mbid: ARCTIC_MONKEYS_MBID, source: "setlistfm" });
    expect(result.autoPick && "disambiguation" in result.autoPick).toBe(false);
    expect(result.candidates).toStrictEqual(ARCTIC_MONKEYS_CANDIDATES);
  });

  it("AC-2: simon and garfunkel → the single exact match is the autoPick even as the second result", async () => {
    const fakes = makeFakes([
      ok(
        searchResponse([
          { name: "Simon & Garfunkel Tribute" },
          { name: "Simon & Garfunkel", mbid: SIMON_MBID },
          { name: "Simon Garfunkel Story" },
        ]),
      ),
    ]);
    const result = await findArtists(makeClient(fakes), "simon and garfunkel");
    expect(result.autoPick).toStrictEqual({ name: "Simon & Garfunkel", mbid: SIMON_MBID, source: "setlistfm" });
    expect(result.candidates.map((c) => c.name)).toEqual([
      "Simon & Garfunkel Tribute",
      "Simon & Garfunkel",
      "Simon Garfunkel Story",
    ]);
  });

  for (const typed of ["Florence and the Machine", "Florence & the Machine", "Florence+the Machine"]) {
    it(`AC-2: ${JSON.stringify(typed)} → the single "Florence + the Machine" result is the autoPick, after 1 request`, async () => {
      const fakes = makeFakes([
        ok(
          searchResponse([
            { name: "Florence Machine Tribute" },
            { name: "Florence + the Machine", mbid: FLORENCE_MBID },
            { name: "Florence" },
          ]),
        ),
      ]);
      const result = await findArtists(makeClient(fakes), typed);
      expect(result.autoPick).toStrictEqual({ name: "Florence + the Machine", mbid: FLORENCE_MBID, source: "setlistfm" });
      expect(result.candidates.map((c) => c.name)).toEqual(["Florence Machine Tribute", "Florence + the Machine", "Florence"]);
      expect(fakes.requests).toHaveLength(1);
    });
  }

  it("AC-2: Panic at the Disco → no exact match (\"!\" is kept), no autoPick; both candidates, Panic! at the Disco first", async () => {
    const fakes = makeFakes([ok(searchResponse([{ name: "Panic! at the Disco" }, { name: "Panic at the Discotheque" }]))]);
    const result = await findArtists(makeClient(fakes), "Panic at the Disco");
    expect(result.autoPick).toBeUndefined();
    expect(result.candidates.map((c) => c.name)).toEqual(["Panic! at the Disco", "Panic at the Discotheque"]);
  });

  it("AC-2: Genesis → two exact matches, no autoPick; the 3 candidates in setlist.fm's order", async () => {
    const fakes = makeFakes([ok(loadFixture("search-genesis.json"))]);
    const result = await findArtists(makeClient(fakes), "Genesis");
    expect(result.autoPick).toBeUndefined();
    expect(result.candidates).toStrictEqual([
      { name: "Genesis", mbid: GENESIS_UK_MBID, disambiguation: "English rock band", source: "setlistfm" },
      { name: "Genesis", mbid: GENESIS_US_MBID, disambiguation: "US psychedelic rock band", source: "setlistfm" },
      { name: "Genesis Owusu", mbid: GENESIS_OWUSU_MBID, source: "setlistfm" },
    ]);
  });

  it("AC-2: Simon & Garfunkel and Simon and Garfunkel both found → two exact matches that differ only by \"&\"/\"and\", no autoPick; both candidates in order", async () => {
    const SIMON_AND_MBID = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
    const fakes = makeFakes([
      ok(
        searchResponse([
          { name: "Simon & Garfunkel", mbid: SIMON_MBID },
          { name: "Simon and Garfunkel", mbid: SIMON_AND_MBID, disambiguation: "tribute duo" },
          { name: "Simon + Garfunkel Story" },
        ]),
      ),
    ]);
    const result = await findArtists(makeClient(fakes), "Simon + Garfunkel");
    expect(result.autoPick).toBeUndefined();
    expect(result.candidates.slice(0, 2)).toStrictEqual([
      { name: "Simon & Garfunkel", mbid: SIMON_MBID, source: "setlistfm" },
      { name: "Simon and Garfunkel", mbid: SIMON_AND_MBID, disambiguation: "tribute duo", source: "setlistfm" },
    ]);
    expect(result.candidates.map((c) => c.name)).toEqual(["Simon & Garfunkel", "Simon and Garfunkel", "Simon + Garfunkel Story"]);
  });

  it("AC-2: Bon → no exact match among 14 results, no autoPick; the first 10 in order, a given disambiguation kept, empty ones absent", async () => {
    const bon = loadFixture<{ artist: Array<{ name: string; mbid: string; disambiguation?: string }> }>("search-bon.json");
    const fakes = makeFakes([ok(bon)]);
    const result = await findArtists(makeClient(fakes), "Bon");
    expect(result.autoPick).toBeUndefined();
    expect(result.candidates).toHaveLength(10);
    expect(result.candidates.map((c) => c.mbid)).toEqual(bon.artist.slice(0, 10).map((a) => a.mbid));
    expect(result.candidates.map((c) => c.name)).toEqual([
      "Bon Jovi",
      "Bon Iver",
      "Bon Entendeur",
      "Bon Scott",
      "Bonobo",
      "Bonnie Raitt",
      "Bon Voyage",
      "Bonnie Tyler",
      "Bon Homme",
      "Bon Garçon",
    ]);
    expect("disambiguation" in result.candidates[0]!).toBe(false);
    expect("disambiguation" in result.candidates[1]!).toBe(false);
    expect(result.candidates[2]!.disambiguation).toBe("French electronic collective");
  });

  it("AC-2: Arctic Monkey → a near-miss name is not an exact match, no autoPick; all 3 candidates, Arctic Monkeys first", async () => {
    const fakes = makeFakes([ok(loadFixture("search-arctic-monkeys.json"))]);
    const result = await findArtists(makeClient(fakes), "Arctic Monkey");
    expect(result.autoPick).toBeUndefined();
    expect(result.candidates).toStrictEqual(ARCTIC_MONKEYS_CANDIDATES);
  });

  it("AC-2: Beatles → a single result that is not an exact match (The Beatles) is no autoPick; it is the one candidate", async () => {
    const fakes = makeFakes([ok(searchResponse([{ name: "The Beatles", mbid: BEATLES_MBID }]))]);
    const result = await findArtists(makeClient(fakes), "Beatles");
    expect(result.autoPick).toBeUndefined();
    expect(result.candidates).toStrictEqual([{ name: "The Beatles", mbid: BEATLES_MBID, source: "setlistfm" }]);
  });
});

// ---------------------------------------------------------------- AC-3 (R1)

describe("the Artist search on the real services (R1)", () => {
  it("AC-3: Simon & Garfunkel → exactly one GET /search/artists with the key, Accept and Accept-Language headers and only artistName, sort and p", async () => {
    const fakes = makeFakes([ok(searchResponse([{ name: "Simon & Garfunkel", mbid: SIMON_MBID }]))]);
    await findArtists(makeClient(fakes), "Simon & Garfunkel");
    expect(fakes.requests).toHaveLength(1);
    const request = fakes.requests[0]!;
    expect(request.method).toBe("GET");
    expect(request.url).toBe(
      "https://api.setlist.fm/rest/1.0/search/artists?artistName=Simon%20%26%20Garfunkel&sort=relevance&p=1",
    );
    expect(request.headers.get("x-api-key")).toBe(API_KEY);
    expect(request.headers.get("accept")).toBe("application/json");
    expect(request.headers.get("accept-language")).toBe("en");
    expect([...request.parsed.searchParams.keys()].sort()).toEqual(["artistName", "p", "sort"]);
  });

  it("AC-3: \"  Arctic Monkeys  \" → the typed name is trimmed before it is sent (artistName=Arctic Monkeys)", async () => {
    const fakes = makeFakes([ok(loadFixture("search-arctic-monkeys.json"))]);
    const result = await findArtists(makeClient(fakes), "  Arctic Monkeys  ");
    expect(fakes.requests).toHaveLength(1);
    expect(fakes.requests[0]!.parsed.searchParams.get("artistName")).toBe("Arctic Monkeys");
    expect(fakes.requests[0]!.url).toBe(
      "https://api.setlist.fm/rest/1.0/search/artists?artistName=Arctic%20Monkeys&sort=relevance&p=1",
    );
    expect(result.autoPick).toStrictEqual({ name: "Arctic Monkeys", mbid: ARCTIC_MONKEYS_MBID, source: "setlistfm" });
  });

  it("AC-3: Bon with total 42 → only the first page is used: exactly 1 request, no p=2", async () => {
    const fakes = makeFakes([ok({ ...loadFixture<Record<string, unknown>>("search-bon.json"), itemsPerPage: 10, total: 42 })]);
    const result = await findArtists(makeClient(fakes), "Bon");
    expect(fakes.requests).toHaveLength(1);
    expect(fakes.requests[0]!.parsed.searchParams.get("p")).toBe("1");
    expect(result.candidates).toHaveLength(10);
  });

  it("AC-3: an Artist search and then two Setlist pages on the same services start at T0, T0+500 and T0+1000, waiting only through the injected sleep", async () => {
    const fakes = makeFakes([
      ok(loadFixture("search-arctic-monkeys.json")),
      ok(emptySetlistsPage(1, 1047)),
      ok({ type: "setlists", itemsPerPage: 20, page: 2, total: 1047, setlist: [loadFixtureA()] }),
    ]);
    const services = makeClient(fakes);
    await findArtists(services, "Arctic Monkeys");
    await listSetlists(services, ARCTIC_MONKEYS_MBID, 1);
    await listSetlists(services, ARCTIC_MONKEYS_MBID, 2);
    expect(paths(fakes.requests)).toEqual([
      SEARCH_PATH,
      `/rest/1.0/artist/${ARCTIC_MONKEYS_MBID}/setlists`,
      `/rest/1.0/artist/${ARCTIC_MONKEYS_MBID}/setlists`,
    ]);
    expect(fakes.requests.map((r) => r.at - T0)).toEqual([0, 500, 1000]);
    // the fake clock moves only when the injected sleep is called
    expect(fakes.sleeps.reduce((a, b) => a + b, 0)).toBe(1000);
  });

  it("AC-3: HTTP 429 (Retry-After: 1) twice, then the answer → 3 search requests, two 1000 ms waits, the same result as a first answer", async () => {
    const fakes = makeFakes([tooManyRequests("1"), tooManyRequests("1"), ok(loadFixture("search-arctic-monkeys.json"))]);
    const result = await findArtists(makeClient(fakes), "Arctic Monkeys");
    expect(paths(fakes.requests)).toEqual([SEARCH_PATH, SEARCH_PATH, SEARCH_PATH]);
    expect(fakes.requests[1]!.url).toBe(fakes.requests[0]!.url);
    expect(fakes.requests[2]!.url).toBe(fakes.requests[0]!.url);
    expect(fakes.sleeps.filter((ms) => ms === 1000)).toHaveLength(2);
    // each retry is sent only after its 1000 ms wait: the first at T0, then one second apart
    expect(fakes.requests.map((r) => r.at - T0)).toEqual(RETRY_TIMES);

    const first = makeFakes([ok(loadFixture("search-arctic-monkeys.json"))]);
    const firstResult = await findArtists(makeClient(first), "Arctic Monkeys");
    expect(result).toStrictEqual(firstResult);
    expect(result.autoPick).toStrictEqual({ name: "Arctic Monkeys", mbid: ARCTIC_MONKEYS_MBID, source: "setlistfm" });
    expect(result.candidates).toStrictEqual(ARCTIC_MONKEYS_CANDIDATES);
  });

  it("AC-3: HTTP 500 → the setlist.fm request error naming 500, after exactly 1 request (no retry)", async () => {
    const fakes = makeFakes([serverError, ok(loadFixture("search-arctic-monkeys.json"))]);
    const err = await captureError(findArtists(makeClient(fakes), "Arctic Monkeys"));
    expect(err).toBeInstanceOf(SetlistFmRequestError);
    expect((err as SetlistFmRequestError).status).toBe(500);
    expect(errorText(err)).toContain("500");
    expect(fakes.requests).toHaveLength(1);
  });

  it("AC-3: no setlist.fm key in the settings store → the missing-setlist.fm-key error, no request", async () => {
    const fakes = makeFakes([ok(loadFixture("search-arctic-monkeys.json"))]);
    const err = await captureError(findArtists(makeClient(fakes, { apiKey: null }), "Arctic Monkeys"));
    expect(err).toBeInstanceOf(MissingSetlistFmApiKeyError);
    expect(fakes.fetch).not.toHaveBeenCalled();
  });

  it("AC-3: an empty setlist.fm key (\"\") in the settings store → the missing-setlist.fm-key error, no request", async () => {
    const fakes = makeFakes([ok(loadFixture("search-arctic-monkeys.json"))]);
    const err = await captureError(findArtists(makeClient(fakes, { apiKey: "" }), "Arctic Monkeys"));
    expect(err).toBeInstanceOf(MissingSetlistFmApiKeyError);
    expect(fakes.fetch).not.toHaveBeenCalled();
  });

  it("AC-3: the Artist-not-found, rate-limit, request and missing-key errors never show the setlist.fm key", async () => {
    const notFoundFakes = makeFakes([notFound]);
    const artistNotFound = await captureError(findArtists(makeClient(notFoundFakes), "Xyzzq Nonexistent"));
    expect(artistNotFound).toBeInstanceOf(ArtistNotFoundError);
    expect(errorText(artistNotFound)).toContain("Xyzzq Nonexistent");

    const rateLimitFakes = makeFakes([tooManyRequests("1"), tooManyRequests("1"), tooManyRequests("1"), tooManyRequests("1")]);
    const rateLimit = await captureError(findArtists(makeClient(rateLimitFakes), "Genesis"));
    expect(rateLimit).toBeInstanceOf(SetlistFmRateLimitError);
    expect(rateLimitFakes.requests).toHaveLength(4);
    // the error does tell what happened, so the no-key check below reads a real text
    expect(errorText(rateLimit)).toContain("HTTP 429 after 4 attempts");
    // every request did carry the key, so it was there to leak
    for (const request of rateLimitFakes.requests) expect(request.headers.get("x-api-key")).toBe(API_KEY);

    const requestFakes = makeFakes([serviceUnavailable]);
    const requestError = await captureError(findArtists(makeClient(requestFakes), "Genesis"));
    expect(requestError).toBeInstanceOf(SetlistFmRequestError);
    expect((requestError as SetlistFmRequestError).status).toBe(503);
    expect(errorText(requestError)).toContain("/search/artists");
    expect(errorText(requestError)).toContain("HTTP 503");
    expect(requestFakes.requests[0]!.headers.get("x-api-key")).toBe(API_KEY);

    const noKeyFakes = makeFakes([]);
    const missingKey = await captureError(findArtists(makeClient(noKeyFakes, { apiKey: null }), "Genesis"));
    expect(missingKey).toBeInstanceOf(MissingSetlistFmApiKeyError);
    expect(errorText(missingKey)).toContain("No setlist.fm API key found.");
    expect(errorText(missingKey)).toContain("setlistfmApiKey");

    for (const [label, err] of [
      ["Artist not found", artistNotFound],
      ["rate limit", rateLimit],
      ["request error", requestError],
      ["missing key", missingKey],
    ] as const) {
      expect(errorText(err), label).not.toContain(API_KEY);
    }
  });
});
