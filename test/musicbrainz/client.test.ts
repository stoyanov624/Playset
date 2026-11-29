// The MusicBrainz client: the Artist search used as setlist.fm's typo fallback. Driven through the
// module's entry point over a scripted fake fetch and a fake clock (no network): the request and its
// User-Agent, the fuzzy query, reading hits, the shared throttle, busy answers (503), other failures,
// the 3-second timeout, cancellation and the allowed addresses.
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError, createRequester } from "../../src/core/http/index.js";
import {
  MusicBrainzSearchError,
  createMusicBrainzClient,
  musicBrainzRequestPolicy,
} from "../../src/core/musicbrainz/index.js";
import {
  ACDC_ARTISTS,
  ARCTIC_MONKY_ARTISTS,
  MB_CONFIG,
  MB_CONTACT,
  MB_SEARCH_URL,
  RADIOHEAD_MBID,
  RADIOHED_ARTISTS,
  SETLISTFM_API_KEY,
  T0,
  captureError,
  decodedQuery,
  errorText,
  hangUntilAborted,
  json,
  loadMusicBrainz,
  makeFakes,
  mbBody,
  mbBusy,
  networkFailure,
  ok,
  settle,
  type Answer,
  type Fakes,
} from "./fixtures/fakes";

function client(fakes: Fakes, config: { contact: string; appVersion: string } = MB_CONFIG) {
  return createMusicBrainzClient(config, { fetch: fakes.fetch, sleep: fakes.sleep, now: fakes.now });
}

const radiohed = () => ok(loadMusicBrainz("search-radiohed.json"));
const positive = (sleeps: number[]) => sleeps.filter((ms) => ms > 0);

/** What a failed MusicBrainz search says went wrong; the HTTP failure, when there was one, is its cause. */
type Failure =
  | { http: { kind: "rate-limited" | "status" | "network"; status?: number } }
  | { unreadable: true }
  | { timedOut: true }
  | { cancelled: true };

function expectSearchFailure(err: unknown, failure: Failure) {
  expect(err).toBeInstanceOf(MusicBrainzSearchError);
  const { message, cause } = err as MusicBrainzSearchError & { cause?: unknown };
  if ("http" in failure) {
    expect(cause).toBeInstanceOf(HttpError);
    expect((cause as HttpError).kind).toBe(failure.http.kind);
    expect((cause as HttpError).status).toBe(failure.http.status);
    return;
  }
  expect(cause).not.toBeInstanceOf(HttpError);
  if ("timedOut" in failure) {
    expect(message).toMatch(/in time/i);
    expect(message).not.toMatch(/cancel/i);
  } else if ("cancelled" in failure) {
    expect(message).toMatch(/cancel/i);
    expect(message).not.toMatch(/in time/i);
  } else {
    expect(message).not.toMatch(/cancel|in time/i);
  }
}

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------- AC-1

describe("the MusicBrainz Artist search request (H1)", () => {
  it("AC-1: one GET to https://musicbrainz.org/ws/2/artist with exactly query, fmt=json and limit=8", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    await client(fakes).searchArtists("radiohed");
    expect(fakes.requests).toHaveLength(1);
    const request = fakes.requests[0]!;
    expect(request.method).toBe("GET");
    expect(request.parsed.origin + request.parsed.pathname).toBe(MB_SEARCH_URL);
    expect([...request.parsed.searchParams.keys()].sort()).toEqual(["fmt", "limit", "query"]);
    expect(request.parsed.searchParams.get("fmt")).toBe("json");
    expect(request.parsed.searchParams.get("limit")).toBe("8");
    expect(decodedQuery(request)).toBe("radiohed~");
  });

  it("AC-1: sends User-Agent \"Playset/0.1.0 ( https://example.org/playset )\" and Accept: application/json", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    await client(fakes).searchArtists("radiohed");
    const { headers } = fakes.requests[0]!;
    expect(headers.get("user-agent")).toBe("Playset/0.1.0 ( https://example.org/playset )");
    expect(headers.get("accept")).toBe("application/json");
  });

  it("AC-1: the User-Agent is built from the given contact and app version (mailto-free@example.org, 1.4.2)", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    await client(fakes, { contact: "mailto-free@example.org", appVersion: "1.4.2" }).searchArtists("radiohed");
    expect(fakes.requests[0]!.headers.get("user-agent")).toBe("Playset/1.4.2 ( mailto-free@example.org )");
  });

  it("AC-1: sends no setlist.fm key and no other secret-carrying header (no x-api-key, Authorization or Cookie)", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    await client(fakes).searchArtists("radiohed");
    const { headers, url } = fakes.requests[0]!;
    expect(headers.has("x-api-key")).toBe(false);
    expect(headers.has("authorization")).toBe(false);
    expect(headers.has("cookie")).toBe(false);
    const everything = [url, ...[...headers.entries()].map(([k, v]) => `${k}: ${v}`)].join("\n");
    expect(everything).not.toContain(SETLISTFM_API_KEY);
  });
});

// ---------------------------------------------------------------- AC-2

describe("the fuzzy MusicBrainz query (Q1)", () => {
  const cases: Array<[string, string]> = [
    ["radiohed", "radiohed~"],
    ["arctic monky", "arctic~ monky~"],
    ["Arctic Monky", "Arctic~ Monky~"],
    ["AC/DC", "AC\\/DC~"],
    ["ac/dc", "ac\\/dc~"],
    ["U2 live", "U2 live~"],
    ["the national", "the national~"],
    ["Florence + the Machine", "Florence~ \\+ the Machine~"],
    ["Simon & Garfunkel", "Simon~ \\& Garfunkel~"],
    ["Guns N' Roses", "Guns~ N' Roses~"],
    ["blink-182", "blink\\-182~"],
    ["Sunn O)))", "Sunn~ O\\)\\)\\)~"],
    ["Panic! at the Disco", "Panic\\!~ at the Disco~"],
    ["sigur rós", "sigur~ rós"],
    ["Beyoncé", "Beyoncé~"],
  ];

  for (const [typed, query] of cases) {
    it(`AC-2: ${JSON.stringify(typed)} → decoded query ${JSON.stringify(query)}`, async () => {
      const fakes = makeFakes({ musicbrainz: [ok(mbBody([]))] });
      await client(fakes).searchArtists(typed);
      expect(fakes.requests).toHaveLength(1);
      expect(decodedQuery(fakes.requests[0]!)).toBe(query);
    });
  }

  it("AC-2: every Lucene special character is preceded by a backslash; a token of 4+ characters before escaping gets \"~\"", async () => {
    const typed = 'a+bc -c &&de ||e !f (gh) {h} [i] ^j "k" ~l *m ?n :o \\p /q';
    const expected = 'a\\+bc~ \\-c \\&\\&de~ \\|\\|e \\!f \\(gh\\)~ \\{h\\} \\[i\\] \\^j \\"k\\" \\~l \\*m \\?n \\:o \\\\p \\/q';
    const fakes = makeFakes({ musicbrainz: [ok(mbBody([]))] });
    await client(fakes).searchArtists(typed);
    expect(decodedQuery(fakes.requests[0]!)).toBe(expected);
  });

  it("AC-2: tokens of 3 characters stay plain and tokens of exactly 4 characters get \"~\" (\"the band\")", async () => {
    const fakes = makeFakes({ musicbrainz: [ok(mbBody([]))] });
    await client(fakes).searchArtists("the band");
    expect(decodedQuery(fakes.requests[0]!)).toBe("the band~");
  });

  it("AC-2: the escaped \"+\" is sent as %5C%2B, never as a raw \"+\" (Florence + the Machine)", async () => {
    const fakes = makeFakes({ musicbrainz: [ok(mbBody([]))] });
    await client(fakes).searchArtists("Florence + the Machine");
    const rawQuery = fakes.requests[0]!.parsed.search;
    expect(rawQuery).toContain("%5C%2B");
    expect(rawQuery).not.toContain("+");
    expect(decodedQuery(fakes.requests[0]!)).toBe("Florence~ \\+ the Machine~");
  });

  it("AC-2: letter case is kept (\"RadioHed\" → \"RadioHed~\")", async () => {
    const fakes = makeFakes({ musicbrainz: [ok(mbBody([]))] });
    await client(fakes).searchArtists("RadioHed");
    expect(decodedQuery(fakes.requests[0]!)).toBe("RadioHed~");
  });

  const operators: Array<[string, string]> = [
    ["Hall AND Oates", "Hall~ and Oates~"],
    ["x NOT y", "x not y"],
    ["a OR b", "a or b"],
  ];
  for (const [typed, query] of operators) {
    it(`AC-2: a token AND, OR or NOT is sent lower case (${JSON.stringify(typed)} → ${JSON.stringify(query)})`, async () => {
      const fakes = makeFakes({ musicbrainz: [ok(mbBody([]))] });
      await client(fakes).searchArtists(typed);
      expect(fakes.requests).toHaveLength(1);
      expect(decodedQuery(fakes.requests[0]!)).toBe(query);
    });
  }
});

// ---------------------------------------------------------------- AC-3

describe("reading MusicBrainz hits (B1, B2)", () => {
  it("AC-3: radiohed → the three hits with a score of 70 or more, in MusicBrainz's order, with name, mbid and disambiguation only", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    const artists = await client(fakes).searchArtists("radiohed");
    expect(artists).toStrictEqual(RADIOHED_ARTISTS);
  });

  it("AC-3: no tags, aliases, country, type, sort name or score appear in the result", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    const artists = await client(fakes).searchArtists("radiohed");
    for (const artist of artists as unknown as Array<Record<string, unknown>>) {
      for (const key of Object.keys(artist)) expect(["name", "mbid", "disambiguation"]).toContain(key);
    }
  });

  it("AC-3: arctic monky → 4 hits (Thelonious Monk, score 69, is left out)", async () => {
    const fakes = makeFakes({ musicbrainz: [ok(loadMusicBrainz("search-arctic-monky.json"))] });
    const artists = await client(fakes).searchArtists("arctic monky");
    expect(artists).toStrictEqual(ARCTIC_MONKY_ARTISTS);
  });

  it("AC-3: ac/dc → AC/DC and AC/DC UK (AC/DCeased, score 52, is left out)", async () => {
    const fakes = makeFakes({ musicbrainz: [ok(loadMusicBrainz("search-acdc.json"))] });
    const artists = await client(fakes).searchArtists("ac/dc");
    expect(artists).toStrictEqual(ACDC_ARTISTS);
  });

  it("AC-3: a score of exactly 70 is kept, 69.9 is not", async () => {
    const fakes = makeFakes({
      musicbrainz: [
        ok(
          mbBody([
            { id: RADIOHEAD_MBID, name: "Radiohead", score: 70 },
            { id: "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a", name: "Radio Head Mondays", score: 69.9 },
          ]),
        ),
      ],
    });
    expect(await client(fakes).searchArtists("radiohed")).toStrictEqual([{ name: "Radiohead", mbid: RADIOHEAD_MBID }]);
  });

  it("AC-3: disambiguation is absent when it is an empty string, only whitespace or not a string", async () => {
    const hits = [
      { id: "11111111-1111-4111-8111-111111111111", name: "A One", score: 100, disambiguation: "" },
      { id: "22222222-2222-4222-8222-222222222222", name: "A Two", score: 99, disambiguation: "   " },
      { id: "33333333-3333-4333-8333-333333333333", name: "A Three", score: 98, disambiguation: 42 },
      { id: "44444444-4444-4444-8444-444444444444", name: "A Four", score: 97, disambiguation: null },
      { id: "55555555-5555-4555-8555-555555555555", name: "A Five", score: 96, disambiguation: "Welsh choir" },
    ];
    const fakes = makeFakes({ musicbrainz: [ok(mbBody(hits))] });
    const artists = await client(fakes).searchArtists("a one");
    expect(artists).toStrictEqual([
      { name: "A One", mbid: "11111111-1111-4111-8111-111111111111" },
      { name: "A Two", mbid: "22222222-2222-4222-8222-222222222222" },
      { name: "A Three", mbid: "33333333-3333-4333-8333-333333333333" },
      { name: "A Four", mbid: "44444444-4444-4444-8444-444444444444" },
      { name: "A Five", mbid: "55555555-5555-4555-8555-555555555555", disambiguation: "Welsh choir" },
    ]);
  });

  it("AC-3: a hit whose id or name is missing, empty or not a string, or whose score is not a number, is skipped; the others are kept", async () => {
    const hits = [
      { score: "100", id: RADIOHEAD_MBID, name: "Radiohead" },
      { score: 100, id: "a74b1b7f-71a5-4011-9441-000000000001", name: "" },
      { score: 100, name: "No Id" },
      { score: 100, id: "", name: "Empty Id" },
      { score: 100, id: 12345, name: "Number Id" },
      { score: 100, id: "a74b1b7f-71a5-4011-9441-000000000002" },
      { score: 100, id: "a74b1b7f-71a5-4011-9441-000000000003", name: ["Radiohead"] },
      { id: "a74b1b7f-71a5-4011-9441-000000000004", name: "No Score" },
      { score: null, id: "a74b1b7f-71a5-4011-9441-000000000005", name: "Null Score" },
      { score: 90, id: "7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b", name: "radiohead 3" },
    ];
    const fakes = makeFakes({ musicbrainz: [ok(mbBody(hits))] });
    expect(await client(fakes).searchArtists("radiohed")).toStrictEqual([
      { name: "radiohead 3", mbid: "7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b" },
    ]);
  });

  it("AC-3: the PRD's two unreadable hits (score \"100\" as text, empty name) are both skipped → empty result", async () => {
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
    expect(await client(fakes).searchArtists("radiohed")).toStrictEqual([]);
  });

  const emptyBodies: Array<[string, unknown]> = [
    ["an empty artists list", { created: "2026-11-28T10:12:44.000Z", count: 0, offset: 0, artists: [] }],
    ["no artists list at all", { created: "2026-11-28T10:12:44.000Z", count: 0, offset: 0 }],
    ["only hits under 70", mbBody([{ id: RADIOHEAD_MBID, name: "Radiohead", score: 12 }])],
  ];
  for (const [label, body] of emptyBodies) {
    it(`AC-3: ${label} → an empty result, not a failure`, async () => {
      const fakes = makeFakes({ musicbrainz: [ok(body)] });
      expect(await client(fakes).searchArtists("radiohed")).toStrictEqual([]);
    });
  }
});

// ---------------------------------------------------------------- AC-4

describe("one MusicBrainz throttle (T1)", () => {
  it("AC-4: the first request is not delayed; each next one starts at least 1100 ms after the previous start", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed(), radiohed(), radiohed()] });
    const mb = client(fakes);
    await mb.searchArtists("radiohed");
    await mb.searchArtists("radiohe");
    await mb.searchArtists("radiohead");
    const starts = fakes.requests.map((r) => r.at - T0);
    expect(starts[0]).toBe(0);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(1100);
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(1100);
    expect(positive(fakes.sleeps).length).toBeGreaterThan(0);
  });

  it("AC-4: searches started together by different callers are still spaced 1100 ms apart", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed(), radiohed(), radiohed()] });
    const mb = client(fakes);
    await Promise.all([mb.searchArtists("radiohed"), mb.searchArtists("radiohe"), mb.searchArtists("radiohead")]);
    const starts = fakes.requests.map((r) => r.at - T0).sort((a, b) => a - b);
    expect(starts).toHaveLength(3);
    expect(starts[0]).toBe(0);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(1100);
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(1100);
  });
});

// ---------------------------------------------------------------- AC-5

describe("busy MusicBrainz (503) (T1, S2)", () => {
  it("AC-5: a 503 fails the search at once: exactly one request, no wait, no retry", async () => {
    const fakes = makeFakes({ musicbrainz: [mbBusy("1"), radiohed()] });
    const err = await captureError(client(fakes).searchArtists("radiohed"));
    expectSearchFailure(err, { http: { kind: "rate-limited", status: 503 } });
    expect(fakes.requests).toHaveLength(1);
    expect(positive(fakes.sleeps)).toEqual([]);
  });

  it("AC-5: a Retry-After over 60 s holds back the next request for 60 s only (Retry-After: 120)", async () => {
    const fakes = makeFakes({ musicbrainz: [mbBusy("120"), radiohed()] });
    const mb = client(fakes);
    expectSearchFailure(await captureError(mb.searchArtists("radiohed")), { http: { kind: "rate-limited", status: 503 } });
    // no timer is faked here, so the 3 s timeout never fires on the fake clock's 60 s wait
    expect(await mb.searchArtists("radiohead")).toStrictEqual(RADIOHED_ARTISTS);
    expect(fakes.requests).toHaveLength(2);
    expect(fakes.requests[1]!.at - fakes.requests[0]!.at).toBeGreaterThanOrEqual(60000);
    expect(fakes.requests[1]!.at - fakes.requests[0]!.at).toBeLessThan(61100);
  });

  const holdBacks: Array<[string, string | null, number]> = [
    ["Retry-After: 2", "2", 2000],
    ["Retry-After: 1.5", "1.5", 1500],
    ["Retry-After: 3", "3", 3000],
    ["no Retry-After (1 s default, the 1100 ms throttle wins)", null, 1100],
    ["Retry-After not a number (1 s default, the throttle wins)", "soon", 1100],
  ];
  for (const [label, retryAfter, atLeast] of holdBacks) {
    it(`AC-5: ${label} holds back the next request to at least ${atLeast} ms after the busy answer`, async () => {
      const fakes = makeFakes({ musicbrainz: [mbBusy(retryAfter), radiohed()] });
      const mb = client(fakes);
      await captureError(mb.searchArtists("radiohed"));
      const artists = await mb.searchArtists("radiohead");
      expect(artists).toStrictEqual(RADIOHED_ARTISTS);
      expect(fakes.requests).toHaveLength(2);
      expect(fakes.requests[1]!.at - fakes.requests[0]!.at).toBeGreaterThanOrEqual(atLeast);
    });
  }

  it("AC-5: the hold-back counts from when the busy answer arrived (answer 400 ms after the request, Retry-After: 2)", async () => {
    const fakes = makeFakes({ musicbrainz: [] });
    const mb = client(fakes);
    // the busy answer arrives 400 ms after its request started
    const slowBusy: Answer = async (request) => {
      await fakes.sleep(400);
      return mbBusy("2")(request);
    };
    fakes.enqueueMusicBrainz(slowBusy, radiohed());
    await captureError(mb.searchArtists("radiohed"));
    await mb.searchArtists("radiohead");
    expect(fakes.requests[1]!.at - fakes.requests[0]!.at).toBeGreaterThanOrEqual(2400);
  });
});

// ---------------------------------------------------------------- AC-6

describe("other MusicBrainz failures (S2)", () => {
  const failures: Array<[string, Answer, Failure]> = [
    ["HTTP 400", json(400, { error: "Invalid query" }), { http: { kind: "status", status: 400 } }],
    [
      "HTTP 429 (with Retry-After: 5)",
      json(429, { error: "Too Many Requests" }, { "retry-after": "5" }),
      { http: { kind: "rate-limited", status: 429 } },
    ],
    ["HTTP 500", json(500, { error: "Internal Server Error" }), { http: { kind: "status", status: 500 } }],
    ["HTTP 502", json(502, "<html>Bad Gateway</html>"), { http: { kind: "status", status: 502 } }],
    ["a network error (ECONNRESET)", networkFailure, { http: { kind: "network" } }],
    ["a 200 body that is not JSON", json(200, "<html>busy</html>"), { unreadable: true }],
    [
      "a 200 body whose artists is not a list",
      ok({ created: "2026-11-28T10:12:44.000Z", count: 1, offset: 0, artists: "none" }),
      { unreadable: true },
    ],
  ];

  for (const [label, answer, failure] of failures) {
    it(`AC-6: ${label} → the search fails after exactly one request, with no retry and no hold-back`, async () => {
      const fakes = makeFakes({ musicbrainz: [answer, radiohed()] });
      const mb = client(fakes);
      const err = await captureError(mb.searchArtists("radiohed"));
      expectSearchFailure(err, failure);
      expect(fakes.requests).toHaveLength(1);
      expect(positive(fakes.sleeps)).toEqual([]);
      // no hold-back: the next search waits only for the 1100 ms throttle, never for a Retry-After
      await mb.searchArtists("radiohead");
      expect(fakes.requests[1]!.at - fakes.requests[0]!.at).toBeGreaterThanOrEqual(1100);
      expect(fakes.requests[1]!.at - fakes.requests[0]!.at).toBeLessThan(2000);
    });

    it(`AC-6: ${label} → no failure text contains the contact`, async () => {
      const fakes = makeFakes({ musicbrainz: [answer] });
      const err = await captureError(client(fakes).searchArtists("radiohed"));
      expect(errorText(err)).not.toContain(MB_CONTACT);
      expect(errorText(err)).not.toContain("example.org/playset");
    });
  }

  it("AC-6: a busy (503) failure's text does not contain the contact either", async () => {
    const fakes = makeFakes({ musicbrainz: [mbBusy("1")] });
    const err = await captureError(client(fakes).searchArtists("radiohed"));
    expect(errorText(err)).not.toContain(MB_CONTACT);
  });
});

// ---------------------------------------------------------------- AC-7

describe("timeout and cancellation (T2)", () => {
  it("AC-7: a request that has not answered after 3 s fails as timed out; its signal is aborted; not settled at 2999 ms", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date"] });
    const fakes = makeFakes({ clock: "timers", musicbrainz: [hangUntilAborted] });
    const search = client(fakes).searchArtists("radiohed");
    const outcome = captureError(search);
    await vi.advanceTimersByTimeAsync(2999);
    expect((await settle(search)).settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const err = await outcome;
    expectSearchFailure(err, { timedOut: true });
    expect(fakes.requests).toHaveLength(1);
    expect(fakes.requests[0]!.signal?.aborted).toBe(true);
    expect(errorText(err)).not.toContain(MB_CONTACT);
  });

  it("AC-7: a late answer after the timeout is ignored and nothing more is sent", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date"] });
    let answerLate!: (res: Response) => void;
    // ignores the abort signal and answers 5 s after it was sent
    const late: Answer = () =>
      new Promise<Response>((resolve) => {
        answerLate = resolve;
      });
    const fakes = makeFakes({ clock: "timers", musicbrainz: [late] });
    const search = client(fakes).searchArtists("radiohed");
    const outcome = captureError(search);
    await vi.advanceTimersByTimeAsync(3000);
    const err = await outcome;
    expectSearchFailure(err, { timedOut: true });
    answerLate(new Response(JSON.stringify(loadMusicBrainz("search-radiohed.json")), { status: 200 }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(fakes.requests).toHaveLength(1);
  });

  it("AC-7: the 3 s include waiting for a hold-back: after a 503 with Retry-After: 10 the next search times out and sends nothing", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date"] });
    const fakes = makeFakes({ clock: "timers", musicbrainz: [mbBusy("10"), radiohed()] });
    const mb = client(fakes);
    await captureError(mb.searchArtists("radiohed"));
    expect(fakes.requests).toHaveLength(1);
    const outcome = captureError(mb.searchArtists("radiohead"));
    await vi.advanceTimersByTimeAsync(3000);
    expectSearchFailure(await outcome, { timedOut: true });
    await vi.advanceTimersByTimeAsync(20000);
    expect(fakes.requests).toHaveLength(1);
  });

  it("AC-7: a timed-out search does not delay the next search beyond the throttle", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date"] });
    const fakes = makeFakes({ clock: "timers", musicbrainz: [hangUntilAborted, radiohed()] });
    const mb = client(fakes);
    const timedOut = captureError(mb.searchArtists("radiohed"));
    await vi.advanceTimersByTimeAsync(3000);
    expectSearchFailure(await timedOut, { timedOut: true });
    // 3 s after the first request started, the 1100 ms throttle has long passed: the next search starts at once
    const next = mb.searchArtists("radiohead");
    await vi.advanceTimersByTimeAsync(0);
    expect(fakes.requests).toHaveLength(2);
    expect(fakes.requests[1]!.at - fakes.requests[0]!.at).toBe(3000);
    expect(await next).toStrictEqual(RADIOHED_ARTISTS);
  });

  it("AC-7: a signal already aborted at the call → fails, no request at all", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    const controller = new AbortController();
    controller.abort();
    const err = await captureError(client(fakes).searchArtists("radiohed", { signal: controller.signal }));
    expectSearchFailure(err, { cancelled: true });
    expect(fakes.requests).toEqual([]);
  });

  it("AC-7: the caller's signal aborting while the request is in flight ends the search at once and aborts the request", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date"] });
    const fakes = makeFakes({ clock: "timers", musicbrainz: [hangUntilAborted, radiohed()] });
    const controller = new AbortController();
    const search = client(fakes).searchArtists("radiohed", { signal: controller.signal });
    const outcome = captureError(search);
    await vi.advanceTimersByTimeAsync(500);
    expect((await settle(search)).settled).toBe(false);
    controller.abort();
    expect((await settle(search)).settled).toBe(true);
    expectSearchFailure(await outcome, { cancelled: true });
    expect(fakes.requests[0]!.signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fakes.requests).toHaveLength(1);
  });

  it("AC-7: the caller's signal aborting while the search waits for its turn ends it at once; no request is sent after the abort", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date"] });
    const fakes = makeFakes({ clock: "timers", musicbrainz: [radiohed(), radiohed()] });
    const mb = client(fakes);
    await mb.searchArtists("radiohed");
    const controller = new AbortController();
    // the second search must wait 1100 ms for the throttle
    const search = mb.searchArtists("radiohead", { signal: controller.signal });
    const outcome = captureError(search);
    await vi.advanceTimersByTimeAsync(300);
    controller.abort();
    expect((await settle(search)).settled).toBe(true);
    expectSearchFailure(await outcome, { cancelled: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(fakes.requests).toHaveLength(1);
  });

  it("AC-7: a search that answers within 3 s is not affected by the timeout", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date"] });
    const fakes = makeFakes({ clock: "timers", musicbrainz: [] });
    const slowOk: Answer = (request) =>
      new Promise<Response>((resolve) => setTimeout(() => resolve(radiohed()(request) as Response), 2500));
    fakes.enqueueMusicBrainz(slowOk);
    const search = client(fakes).searchArtists("radiohed");
    await vi.advanceTimersByTimeAsync(2600);
    expect(await search).toStrictEqual(RADIOHED_ARTISTS);
  });
});

// ---------------------------------------------------------------- AC-8

describe("allowed MusicBrainz addresses (R1)", () => {
  const refused = [
    "https://musicbrainz.org/ws/1/artist?query=x",
    "https://example.org/ws/2/artist",
    "http://musicbrainz.org/ws/2/artist?query=x",
    "https://musicbrainz.org.example.org/ws/2/artist",
    "https://api.setlist.fm/rest/1.0/search/artists?artistName=x",
  ];
  for (const url of refused) {
    it(`AC-8: the MusicBrainz requester refuses ${url} before anything is sent ("refused-url")`, async () => {
      const fakes = makeFakes({ musicbrainz: [radiohed()] });
      const request = createRequester(musicBrainzRequestPolicy, { fetch: fakes.fetch, sleep: fakes.sleep, now: fakes.now });
      let err: unknown;
      try {
        await request(url);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).kind).toBe("refused-url");
      expect(fakes.requests).toEqual([]);
    });
  }

  it("AC-8: the MusicBrainz requester sends a URL under https://musicbrainz.org/ws/2/", async () => {
    const fakes = makeFakes({ musicbrainz: [radiohed()] });
    const request = createRequester(musicBrainzRequestPolicy, { fetch: fakes.fetch, sleep: fakes.sleep, now: fakes.now });
    const res = await request("https://musicbrainz.org/ws/2/artist?query=radiohed~&fmt=json&limit=8");
    expect(res.status).toBe(200);
    expect(fakes.requests).toHaveLength(1);
  });

  it("AC-8: the MusicBrainz policy spaces requests 1100 ms apart and treats 503 as busy (rate-limited)", async () => {
    const fakes = makeFakes({ musicbrainz: [mbBusy("1"), radiohed()] });
    const request = createRequester(musicBrainzRequestPolicy, { fetch: fakes.fetch, sleep: fakes.sleep, now: fakes.now });
    let err: unknown;
    try {
      await request("https://musicbrainz.org/ws/2/artist?query=radiohed~&fmt=json&limit=8");
    } catch (e) {
      err = e;
    }
    expect((err as HttpError).kind).toBe("rate-limited");
    expect((err as HttpError).status).toBe(503);
    await request("https://musicbrainz.org/ws/2/artist?query=radiohead~&fmt=json&limit=8");
    expect(fakes.requests[1]!.at - fakes.requests[0]!.at).toBeGreaterThanOrEqual(1100);
  });
});
