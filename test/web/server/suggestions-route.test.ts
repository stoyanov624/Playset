// Artist suggestions — GET /api/artist-suggestions?name=… (S1–S4, P1): setlist.fm's suggestions,
// MusicBrainz's when setlist.fm has none, empty answers, the query check, setlist.fm errors, the
// "MusicBrainz didn't answer" warning, other methods, and what never leaves the server.
// setlist.fm and MusicBrainz are the routed fake behind the core's real services.
import Database from "better-sqlite3";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createSqliteStore } from "../../../src/web/server/index.js";
import { artistSuggestionsResponseSchema } from "../../../src/web/shared/index.js";
import { expectCatalogueError } from "./fixtures/catalogue";
import {
  A,
  B,
  answer,
  expectContract,
  expectNoLeaks,
  makeHarness,
  networkFailure,
  SETLISTFM_KEY,
  setlistFmRateLimited,
  type Harness,
} from "./fixtures/harness";
import { arcticMonkeysAnswer, arcticMonkeysSearchPayload, genesisAnswer, genesisSearchPayload } from "./fixtures/setlists";
import {
  MB_CONTACT,
  MB_UNAVAILABLE_LINE,
  RADIOHED_SUGGESTIONS,
  SUGGESTIONS_NEVER_SENT,
  expectE28,
  musicBrainzBusy,
  musicBrainzNoHits,
  musicBrainzServerError,
  radiohed,
  setlistFmNoArtists,
  setlistFmSearches,
  suggestPath,
} from "./fixtures/suggestions";

/** Every suggestions answer: no secret, contact, score, env name or stack in its body or headers. */
function expectNothingLeaks(res: { text?: string; body?: unknown; headers: Record<string, unknown> }) {
  expectNoLeaks(res);
  const text = `${res.text ?? ""}\n${JSON.stringify(res.body ?? null)}\n${JSON.stringify(res.headers)}`;
  for (const s of SUGGESTIONS_NEVER_SENT) expect(text).not.toContain(s);
}

const warnLines = (h: Harness) => h.log.of("warn").map((c) => c.message);

// ---------------------------------------------------------------- AC-6

describe("setlist.fm's suggestions (AC-6)", () => {
  it("AC-6: ' Genesis ' → one core call for the trimmed name; 200 with S1's three suggestions, source setlistfm, no fallback key", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.artistSearches.Genesis = genesisSearchPayload();
    const res = await h.get(suggestPath(" Genesis "));
    expect(res.status).toBe(200);
    expect(String(res.headers["content-type"])).toMatch(/^application\/json/);
    expect(res.body).toStrictEqual(genesisAnswer());
    expect(Object.keys(res.body as object)).toEqual(["artists"]);
    expectContract(artistSuggestionsResponseSchema, res.body);
    expect(setlistFmSearches(h)).toEqual(["Genesis"]);
    expect(h.musicBrainzRequests()).toEqual([]);
    expect(h.spotifyRequests()).toEqual([]);
    expectNothingLeaks(res);
  });

  it("AC-6: Arctic Monkeys (an exact single match) → the 3 suggestions, no disambiguation for Arctic Monkeys, no autoPick", async () => {
    const h = makeHarness();
    h.artistSearches["Arctic Monkeys"] = arcticMonkeysSearchPayload();
    const res = await h.get(suggestPath("Arctic Monkeys"));
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual(arcticMonkeysAnswer());
    expect(Object.keys((res.body as { artists: object[] }).artists[0]!)).toEqual(["name", "mbid", "source"]);
    expect(res.text).not.toContain("autoPick");
    expectContract(artistSuggestionsResponseSchema, res.body);
  });

  it("AC-6: each suggestion has exactly name, mbid, disambiguation (when given) and source", async () => {
    const h = makeHarness();
    h.artistSearches.Genesis = genesisSearchPayload();
    const res = await h.get(suggestPath("Genesis"));
    const keys = (res.body as { artists: object[] }).artists.map((a) => Object.keys(a).sort());
    expect(keys).toEqual([
      ["disambiguation", "mbid", "name", "source"],
      ["disambiguation", "mbid", "name", "source"],
      ["mbid", "name", "source"],
    ]);
  });
});

// ---------------------------------------------------------------- AC-7, AC-10

describe("MusicBrainz's suggestions and empty answers (AC-7, AC-10)", () => {
  it("AC-7: radiohed, setlist.fm 404, MusicBrainz B1 → B1's three suggestions, each source musicbrainz; no warning", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.musicBrainz.answers.push(radiohed);
    const res = await h.get(suggestPath("radiohed"));
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ artists: RADIOHED_SUGGESTIONS });
    expectContract(artistSuggestionsResponseSchema, res.body);
    expect(setlistFmSearches(h)).toEqual(["radiohed"]);
    expect(h.musicBrainzRequests()).toHaveLength(1);
    expect(h.log.of("warn")).toEqual([]);
    expect(h.log.of("error")).toEqual([]);
    expectNothingLeaks(res);
  });

  it.each([
    ["busy (503, retry-after: 1)", musicBrainzBusy],
    ["a 500", musicBrainzServerError],
    ["a network failure (ECONNRESET)", networkFailure],
  ])("AC-7, AC-10: MusicBrainz %s → 200 { artists: [] }; warn once with exactly the unavailable line, no details", async (_why, failure) => {
    const h = makeHarness({ musicBrainz: true });
    h.musicBrainz.answers.push(failure);
    const res = await h.get(suggestPath("radiohed"));
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ artists: [] });
    expectContract(artistSuggestionsResponseSchema, res.body);
    expect(h.log.of("warn")).toEqual([{ level: "warn", message: MB_UNAVAILABLE_LINE, details: undefined }]);
    expect(h.log.of("error")).toEqual([]);
    expectNothingLeaks(res);
  });

  it("AC-10: the unavailable line holds no typed name, no Visitor address and no contact", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.musicBrainz.answers.push(musicBrainzBusy);
    await h.get(suggestPath("radiohed"), B);
    const text = h.log.allText();
    expect(text).not.toContain("radiohed");
    expect(text).not.toContain(A);
    expect(text).not.toContain(B);
    expect(text).not.toContain(MB_CONTACT);
  });

  it("AC-7: services built without MusicBrainz → 200 { artists: [] }, 0 MusicBrainz requests, no warning", async () => {
    const h = makeHarness();
    const res = await h.get(suggestPath("radiohed"));
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ artists: [] });
    expect(h.musicBrainzRequests()).toEqual([]);
    expect(setlistFmSearches(h)).toEqual(["radiohed"]);
    expect(warnLines(h)).toEqual([]);
  });

  it("AC-7: 'xq' (under 3 characters, MusicBrainz not asked) → 200 { artists: [] }, no warning", async () => {
    const h = makeHarness({ musicBrainz: true });
    const res = await h.get(suggestPath("xq"));
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ artists: [] });
    expect(setlistFmSearches(h)).toEqual(["xq"]);
    expect(h.musicBrainzRequests()).toEqual([]);
    expect(warnLines(h)).toEqual([]);
  });

  it("AC-7: 'Xyzzq Nonexistent', setlist.fm 200 with no Artist, MusicBrainz no hit → 200 { artists: [] }, never NOT_FOUND", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.artistSearches["Xyzzq Nonexistent"] = setlistFmNoArtists();
    h.musicBrainz.answers.push(musicBrainzNoHits);
    const res = await h.get(suggestPath("Xyzzq Nonexistent"));
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ artists: [] });
    expect(res.text).not.toContain("NOT_FOUND");
    expect(h.musicBrainzRequests()).toHaveLength(1);
    expect(warnLines(h)).toEqual([]);
    expect(h.log.of("error")).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-8

describe("an invalid query (AC-8)", () => {
  it.each([
    ["no name", "/api/artist-suggestions"],
    ["an empty name", "/api/artist-suggestions?name="],
    ["a whitespace-only name", "/api/artist-suggestions?name=%20%20"],
    ["one letter", "/api/artist-suggestions?name=A"],
    ["one letter padded with spaces", "/api/artist-suggestions?name=%20A%20"],
    ["201 characters", `/api/artist-suggestions?name=${"A".repeat(201)}`],
    ["the name given twice", "/api/artist-suggestions?name=Radiohead&name=Muse"],
  ])("AC-8: %s → 400 E-28; no setlist.fm or MusicBrainz request; nothing counted against the address", async (_why, path) => {
    const h = makeHarness({ musicBrainz: true, env: { PLAYSET_SUGGEST_LIMIT: "1" } });
    h.artistSearches.Genesis = genesisSearchPayload();
    const res = await h.get(path);
    expectE28(res);
    expect(h.http.requests).toEqual([]);
    expectNothingLeaks(res);
    const valid = await h.get(suggestPath("Genesis"));
    expect(valid.status).toBe(200);
    expect(valid.body).toStrictEqual(genesisAnswer());
    expect(setlistFmSearches(h)).toEqual(["Genesis"]);
  });

  it("AC-8: after 'name=Radiohead&name=Muse' is rejected, Radiohead and Muse each still make their own core call (nothing cached)", async () => {
    const h = makeHarness();
    expectE28(await h.get("/api/artist-suggestions?name=Radiohead&name=Muse"));
    expect((await h.get(suggestPath("Radiohead"))).body).toStrictEqual({ artists: [] });
    expect((await h.get(suggestPath("Muse"))).body).toStrictEqual({ artists: [] });
    expect(setlistFmSearches(h)).toEqual(["Radiohead", "Muse"]);
  });

  it("AC-8: a name of exactly 200 characters is suggested for", async () => {
    const h = makeHarness();
    const res = await h.get(suggestPath("A".repeat(200)));
    expect(res.status).toBe(200);
    expect(setlistFmSearches(h)).toEqual(["A".repeat(200)]);
  });

  it.each([
    ["U2", "U2"],
    ["MØ", "MØ"],
  ])("AC-8: %s (2 characters) parses → one core call", async (name, sent) => {
    const h = makeHarness();
    const res = await h.get(suggestPath(name));
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ artists: [] });
    expect(setlistFmSearches(h)).toEqual([sent]);
  });
});

// ---------------------------------------------------------------- AC-9

describe("setlist.fm errors (AC-9)", () => {
  it("AC-9: setlist.fm 429 until the core's retries run out → 429 E-14 with Retry-After: 60; warn once", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.artistSearches.Genesis = setlistFmRateLimited;
    const res = await h.get(suggestPath("Genesis"));
    expectCatalogueError(res, "E-14");
    expect(h.log.of("warn")).toHaveLength(1);
    const warning = h.log.textOf(h.log.of("warn")[0]!);
    expect(warning).not.toContain(MB_UNAVAILABLE_LINE);
    // The core's rate-limit error with its cause (PRD 0016 AC-8), no secret and no Visitor address.
    expect(warning).toContain("setlist.fm is rate limiting requests");
    expect(warning).toContain("HTTP 429");
    expect(warning).not.toContain(SETLISTFM_KEY);
    expect(warning).not.toContain(A);
    expect(h.log.of("error")).toEqual([]);
    expect(h.musicBrainzRequests()).toEqual([]);
    expectNothingLeaks(res);
  });

  it("AC-9: setlist.fm 500 → 502 E-16; error once; not cached: the next request makes a new core call and gets S1", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.artistSearches.Genesis = answer(500, { code: 500, status: "Internal Server Error", message: "upstream broke" });
    const res = await h.get(suggestPath("Genesis"));
    expectCatalogueError(res, "E-16");
    expect(res.text).not.toContain("upstream broke");
    expect(res.text).not.toContain("500");
    expect(h.log.of("error")).toHaveLength(1);
    expect(h.log.allText()).not.toContain("sfm-test-key-0f3c9a");
    expectNothingLeaks(res);

    h.artistSearches.Genesis = genesisSearchPayload();
    const searchesBefore = setlistFmSearches(h).length;
    const again = await h.get(suggestPath("Genesis"));
    expect(again.status).toBe(200);
    expect(again.body).toStrictEqual(genesisAnswer());
    expect(setlistFmSearches(h).length).toBe(searchesBefore + 1);
  });

  it("AC-9: a setlist.fm network failure → 502 E-16; error once", async () => {
    const h = makeHarness();
    h.artistSearches.Genesis = networkFailure;
    const res = await h.get(suggestPath("Genesis"));
    expectCatalogueError(res, "E-16");
    expect(res.text).not.toContain("ECONNRESET");
    expect(h.log.of("error")).toHaveLength(1);
  });

  it("AC-9: services without a setlist.fm key → 500 E-25; error once, the key never logged", async () => {
    const h = makeHarness({ setlistFmKey: null });
    const res = await h.get(suggestPath("Genesis"));
    expectCatalogueError(res, "E-25");
    expect(h.log.of("error")).toHaveLength(1);
    expectNothingLeaks(res);
  });

  it("AC-9: any other error from the step → 500 E-25; error once", async () => {
    const h = makeHarness();
    h.overrides.everyServiceThrows = new Error("boom while suggesting");
    const res = await h.get(suggestPath("Genesis"));
    expectCatalogueError(res, "E-25");
    expect(res.text).not.toContain("boom");
    expect(h.log.of("error")).toHaveLength(1);
  });

  it("AC-9: an E-14 is not cached either: the next request makes a new core call", async () => {
    const h = makeHarness();
    h.artistSearches.Genesis = setlistFmRateLimited;
    expectCatalogueError(await h.get(suggestPath("Genesis")), "E-14");
    h.artistSearches.Genesis = genesisSearchPayload();
    const before = setlistFmSearches(h).length;
    const res = await h.get(suggestPath("Genesis"));
    expect(res.body).toStrictEqual(genesisAnswer());
    expect(setlistFmSearches(h).length).toBe(before + 1);
  });
});

// ---------------------------------------------------------------- AC-11

describe("other methods (AC-11)", () => {
  it.each(["post", "put", "delete"] as const)("AC-11: %s /api/artist-suggestions?name=Genesis → 404 E-10; no request upstream", async (method) => {
    const h = makeHarness();
    h.artistSearches.Genesis = genesisSearchPayload();
    const res = await request(h.app)[method]("/api/artist-suggestions?name=Genesis").set("X-Forwarded-For", A);
    expectCatalogueError(res, "E-10");
    expect(h.http.requests).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-19

describe("privacy and safety (AC-19)", () => {
  it("AC-19: suggestions from A and B (hits, misses, errors) → no usage event and no Visitor address in any log line", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.artistSearches.Genesis = genesisSearchPayload();
    h.artistSearches.Muse = answer(500, { code: 500, status: "Internal Server Error" });
    h.musicBrainz.answers.push(radiohed, musicBrainzBusy);
    await h.get(suggestPath("Genesis"), A);
    await h.get(suggestPath("genesis"), B);
    await h.get(suggestPath("radiohed"), A);
    await h.get(suggestPath("radiohe"), B);
    await h.get(suggestPath("Muse"), A);
    await h.get("/api/artist-suggestions?name=A", B);
    expect(h.usage.recorded).toEqual([]);
    const logs = h.log.allText();
    expect(logs).not.toContain(A);
    expect(logs).not.toContain(B);
    expect(logs).not.toContain(MB_CONTACT);
  });

  it("AC-19: with the SQLite store on :memory:, suggestions requests write nothing to it", async () => {
    const db = new Database(":memory:");
    const store = createSqliteStore(db);
    const h = makeHarness({ musicBrainz: true, records: store.records, events: store.events });
    h.artistSearches.Genesis = genesisSearchPayload();
    h.musicBrainz.answers.push(radiohed);
    const tables = () =>
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map(
        ({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()],
      );
    const before = JSON.stringify(tables());
    await h.get(suggestPath("Genesis"));
    await h.get(suggestPath("Genesis"));
    await h.get(suggestPath("radiohed"));
    await h.get(suggestPath("xq"));
    expect(JSON.stringify(tables())).toBe(before);
  });

  it("AC-19: every suggestions answer (200, E-28, E-14, E-16, E-29, E-25) carries the security headers and no-store, and leaks nothing", async () => {
    const h = makeHarness({ musicBrainz: true, env: { PLAYSET_SUGGEST_LIMIT: "5" } });
    h.artistSearches.Genesis = genesisSearchPayload();
    h.artistSearches.Pearl = setlistFmRateLimited;
    h.artistSearches.Muse = answer(503, { code: 503, status: "Service Unavailable", message: "upstream down" });
    h.musicBrainz.answers.push(radiohed, musicBrainzBusy);
    const answers = [
      await h.get(suggestPath("Genesis")),
      await h.get(suggestPath("radiohed")),
      await h.get(suggestPath("radiohe")),
      await h.get("/api/artist-suggestions?name=A"),
      await h.get(suggestPath("Pearl")),
      await h.get(suggestPath("Muse")),
      await h.get(suggestPath("Genesis")),
    ];
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 400, 429, 502, 429]);
    expect((answers.at(-1)!.body as { error: { message: string } }).error.message).toBe(
      "Too many suggestions from here in the last hour.",
    );
    for (const res of answers) {
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(String(res.headers["content-security-policy"])).toContain("default-src 'self'");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["referrer-policy"]).toBe("no-referrer");
      expect(res.headers["x-powered-by"]).toBeUndefined();
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
      expectNothingLeaks(res);
      expect(res.text).not.toContain("upstream down");
    }

    const keyless = makeHarness({ setlistFmKey: null });
    const internal = await keyless.get(suggestPath("Genesis"));
    expect(internal.status).toBe(500);
    expect(internal.headers["cache-control"]).toBe("no-store");
    expectNothingLeaks(internal);
  });
});
