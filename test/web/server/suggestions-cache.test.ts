// The suggestion cache (K1–K5): one per app, keyed by the typed name after trimming, NFKC, lower case
// and collapsed whitespace; fresh for 60 minutes (60 seconds when MusicBrainz didn't answer); at most
// 1000 entries, least recently used dropped; one core call shared by every request for a cache key;
// a call every Visitor left is cancelled and never stored. Time is the app's injected clock.
import { createServer, type RequestListener } from "node:http";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { artistSuggestionsResponseSchema } from "../../../src/web/shared/index.js";
import {
  A,
  B,
  C,
  NOW_ISO,
  expectContract,
  json,
  makeGate,
  makeHarness,
  openStream,
  setlistFmNotFound,
  waitUntil,
  type Answer,
  type Harness,
  type OpenStream,
} from "./fixtures/harness";
import { arcticMonkeysAnswer, arcticMonkeysSearchPayload, genesisAnswer, genesisSearchPayload } from "./fixtures/setlists";
import {
  GENESIS_OWUSU,
  MB_UNAVAILABLE_LINE,
  RADIOHED_SUGGESTIONS,
  expectE29,
  musicBrainzBusy,
  radiohed,
  setlistFmSearch,
  setlistFmSearches,
  suggestPath,
} from "./fixtures/suggestions";

const T0 = Date.parse(NOW_ISO);
const MINUTE = 60_000;

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()!();
});

/**
 * The app behind a real server that also tells the test how many requests the app has taken in and how
 * many of their connections have closed. The app handles a suggestions request synchronously up to the
 * point where it waits for a core call, so once `arrived()` counts a request, that request is waiting
 * (or answered); and a close counted by `closed()` has reached the app's own close listeners too.
 */
async function watched(h: Harness) {
  let arrived = 0;
  let closed = 0;
  const server = createServer((req, res) => {
    res.once("close", () => {
      closed++;
    });
    (h.app as unknown as RequestListener)(req, res);
    arrived++;
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { port, arrived: () => arrived, closed: () => closed };
}

/** Asks for many names over a real server, `batch` at a time; each batch is answered before the next starts. */
async function askAll(port: number, names: string[], batch = 50) {
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < names.length; i += batch) {
    const answers = await Promise.all(
      names.slice(i, i + batch).map((name) => request(base).get(suggestPath(name)).set("X-Forwarded-For", A)),
    );
    expect(answers.map((r) => r.status)).toEqual(answers.map(() => 200));
  }
}

/** The JSON body an open request got, once it ended. */
async function bodyOf(stream: OpenStream): Promise<{ status: number | undefined; body: unknown }> {
  await stream.waitForEnd();
  return { status: stream.status(), body: JSON.parse(stream.raw()) as unknown };
}

/**
 * A setlist.fm Artist search whose first answer waits until `release()` (or rejects, as fetch does, when
 * its request's cancel signal aborts); later searches answer at once. `settled()` tells when the first
 * search has answered or failed.
 */
function heldSearch(answerWith: () => Response | Promise<Response>) {
  const gate = makeGate();
  let calls = 0;
  let settled = false;
  const search: Answer = (signal) => {
    calls++;
    if (calls > 1) return answerWith();
    return new Promise<Response>((resolve, reject) => {
      const fail = () => {
        settled = true;
        reject(signal?.reason ?? new DOMException("This operation was aborted", "AbortError"));
      };
      if (signal?.aborted) return fail();
      signal?.addEventListener("abort", fail, { once: true });
      void gate.pass().then(() => {
        settled = true;
        resolve(answerWith());
      });
    });
  };
  return { search, release: () => gate.release(), calls: () => calls, settled: () => settled };
}

/**
 * A setlist.fm Artist search whose first answer ignores its cancel signal and arrives only on `release()`
 * (a late answer); `answered()` tells when it was handed back. Later searches answer at once.
 */
function lateSearch(answerWith: () => Response) {
  const gate = makeGate();
  let calls = 0;
  let answered = false;
  const search: Answer = async () => {
    calls++;
    if (calls > 1) return answerWith();
    await gate.pass();
    answered = true;
    return answerWith();
  };
  return { search, release: () => gate.release(), calls: () => calls, answered: () => answered };
}

// ---------------------------------------------------------------- AC-12

describe("cache hits (AC-12)", () => {
  it.each([
    ["arctic monkeys", "arctic monkeys"],
    ["  ARCTIC   MONKEYS ", "upper case, outer and inner whitespace"],
    ["Arctic\tMonkeys", "a tab"],
    ["Ａｒｃｔｉｃ Ｍｏｎｋｅｙｓ", "full-width letters"],
  ])("AC-12: 'Arctic Monkeys' at T0, then %j (%s) at T0 + 10 min → the same body, no new request", async (name) => {
    const h = makeHarness({ musicBrainz: true });
    h.artistSearches["Arctic Monkeys"] = arcticMonkeysSearchPayload();
    const first = await h.get(suggestPath("Arctic Monkeys"));
    expect(first.body).toStrictEqual(arcticMonkeysAnswer());
    expect(h.http.requests).toHaveLength(1);

    h.clock.ms = T0 + 10 * MINUTE;
    const hit = await h.get(suggestPath(name), B);
    expect(hit.status).toBe(200);
    expect(hit.body).toStrictEqual(first.body);
    expect(hit.text).toBe(first.text);
    expect(h.http.requests).toHaveLength(1);
    expect(h.musicBrainzRequests()).toEqual([]);
  });

  it("AC-12: 'Björk' then 'Bjo\u0308rk' (o + combining diaeresis, the same after NFKC) → one setlist.fm request, the same body", async () => {
    const h = makeHarness();
    const first = await h.get(suggestPath("Björk"));
    const second = await h.get(suggestPath("Bjo\u0308rk"), B);
    expect(second.status).toBe(200);
    expect(second.body).toStrictEqual(first.body);
    expect(setlistFmSearches(h)).toEqual(["Björk"]);
  });

  it("AC-12: 'Arctic Monkey' (no s) is another cache key → 1 new setlist.fm request", async () => {
    const h = makeHarness();
    h.artistSearches["Arctic Monkeys"] = arcticMonkeysSearchPayload();
    await h.get(suggestPath("Arctic Monkeys"));
    await h.get(suggestPath("Arctic Monkey"));
    expect(setlistFmSearches(h)).toEqual(["Arctic Monkeys", "Arctic Monkey"]);
  });

  it("AC-12: an empty answer is cached too: 'xq' at T0 and at T0 + 5 min → { artists: [] }, 1 setlist.fm request", async () => {
    const h = makeHarness({ musicBrainz: true });
    const first = await h.get(suggestPath("xq"));
    expect(first.body).toStrictEqual({ artists: [] });
    h.clock.ms = T0 + 5 * MINUTE;
    const again = await h.get(suggestPath("xq"));
    expect(again.status).toBe(200);
    expect(again.body).toStrictEqual({ artists: [] });
    expect(setlistFmSearches(h)).toEqual(["xq"]);
  });

  it("AC-12: a cached MusicBrainz answer is served whole, with no MusicBrainz request", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.musicBrainz.answers.push(radiohed);
    await h.get(suggestPath("radiohed"));
    const hit = await h.get(suggestPath("RADIOHED"));
    expect(hit.body).toStrictEqual({ artists: RADIOHED_SUGGESTIONS });
    expectContract(artistSuggestionsResponseSchema, hit.body);
    expect(h.musicBrainzRequests()).toHaveLength(1);
    expect(setlistFmSearches(h)).toEqual(["radiohed"]);
  });

  it("AC-12: reading a fresh entry doesn't change its age (hit at T0 + 59 min, new core call at T0 + 60 min)", async () => {
    const h = makeHarness();
    h.artistSearches.Genesis = genesisSearchPayload();
    await h.get(suggestPath("Genesis"));
    h.clock.ms = T0 + 59 * MINUTE;
    await h.get(suggestPath("Genesis"));
    expect(setlistFmSearches(h)).toHaveLength(1);
    h.clock.ms = T0 + 60 * MINUTE;
    await h.get(suggestPath("Genesis"));
    expect(setlistFmSearches(h)).toHaveLength(2);
  });

  it("AC-12: two apps share no cache", async () => {
    const one = makeHarness();
    one.artistSearches.Genesis = genesisSearchPayload();
    await one.get(suggestPath("Genesis"));
    const two = makeHarness();
    two.artistSearches.Genesis = genesisSearchPayload();
    await two.get(suggestPath("Genesis"));
    expect(setlistFmSearches(two)).toEqual(["Genesis"]);
  });
});

// ---------------------------------------------------------------- AC-13

describe("lifetime (AC-13)", () => {
  it("AC-13: Genesis is fresh until T0 + 60 min (exclusive); then a new core call replaces the entry (K2)", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.artistSearches.Genesis = genesisSearchPayload();
    expect((await h.get(suggestPath("Genesis"))).body).toStrictEqual(genesisAnswer());

    h.clock.ms = T0 + 60 * MINUTE - 1;
    expect((await h.get(suggestPath("genesis"))).body).toStrictEqual(genesisAnswer());
    expect(setlistFmSearches(h)).toHaveLength(1);

    h.artistSearches.Genesis = setlistFmSearch([GENESIS_OWUSU]);
    h.clock.ms = T0 + 60 * MINUTE;
    const owusu = { artists: [{ ...GENESIS_OWUSU, source: "setlistfm" }] };
    expect((await h.get(suggestPath("Genesis"))).body).toStrictEqual(owusu);
    expect(setlistFmSearches(h)).toHaveLength(2);
    expect(h.musicBrainzRequests()).toEqual([]);

    h.clock.ms = T0 + 61 * MINUTE;
    expect((await h.get(suggestPath("Genesis"))).body).toStrictEqual(owusu);
    expect(setlistFmSearches(h)).toHaveLength(2);
  });

  it("AC-13, AC-10: MusicBrainz unavailable → fresh only until T0 + 60 s; hits log nothing; then B1 replaces it (K2)", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.musicBrainz.answers.push(musicBrainzBusy);
    expect((await h.get(suggestPath("radiohed"))).body).toStrictEqual({ artists: [] });
    expect(h.log.of("warn").map((c) => c.message)).toEqual([MB_UNAVAILABLE_LINE]);
    expect([setlistFmSearches(h).length, h.musicBrainzRequests().length]).toEqual([1, 1]);

    h.clock.ms = T0 + 59_999;
    expect((await h.get(suggestPath("radiohed"))).body).toStrictEqual({ artists: [] });
    expect([setlistFmSearches(h).length, h.musicBrainzRequests().length]).toEqual([1, 1]);
    expect(h.log.of("warn")).toHaveLength(1);

    h.clock.ms = T0 + 60_000;
    h.coreClock.advance(60_000);
    h.musicBrainz.answers.push(radiohed);
    expect((await h.get(suggestPath("radiohed"))).body).toStrictEqual({ artists: RADIOHED_SUGGESTIONS });
    expect([setlistFmSearches(h).length, h.musicBrainzRequests().length]).toEqual([2, 2]);
    expect(h.log.of("warn")).toHaveLength(1);
  });

  it("AC-13: a fallback-off answer ('xq') is cached 60 minutes: still a hit at T0 + 30 min and T0 + 59:59.999", async () => {
    const h = makeHarness({ musicBrainz: true });
    await h.get(suggestPath("xq"));
    h.clock.ms = T0 + 30 * MINUTE;
    expect((await h.get(suggestPath("xq"))).body).toStrictEqual({ artists: [] });
    h.clock.ms = T0 + 60 * MINUTE - 1;
    await h.get(suggestPath("xq"));
    expect(setlistFmSearches(h)).toEqual(["xq"]);
    h.clock.ms = T0 + 60 * MINUTE;
    await h.get(suggestPath("xq"));
    expect(setlistFmSearches(h)).toEqual(["xq", "xq"]);
  });

  it("AC-13: services without MusicBrainz ('radiohed', fallback off) → cached 60 minutes, not 60 seconds", async () => {
    const h = makeHarness();
    await h.get(suggestPath("radiohed"));
    h.clock.ms = T0 + 10 * MINUTE;
    await h.get(suggestPath("radiohed"));
    expect(setlistFmSearches(h)).toEqual(["radiohed"]);
  });

  it("AC-13, AC-14: a new core call that replaces a stale entry makes it the most recently used: it outlives 999 newer names (K2, K3)", async () => {
    const h = makeHarness({ env: { PLAYSET_SUGGEST_LIMIT: "100000" } });
    h.artistSearches.Genesis = genesisSearchPayload();
    const { port } = await watched(h);
    await askAll(port, ["Genesis"]);
    h.clock.ms = T0 + MINUTE;
    const others = Array.from({ length: 999 }, (_, i) => `name-${String(i + 2).padStart(4, "0")}`);
    await askAll(port, others.slice(0, 1));
    await askAll(port, others.slice(1));
    expect(setlistFmSearches(h)).toHaveLength(1000);

    // Genesis is stale at T0 + 60 min; its new core call replaces the entry, now the most recently used.
    h.clock.ms = T0 + 60 * MINUTE;
    await askAll(port, ["Genesis"]);
    expect(setlistFmSearches(h)).toHaveLength(1001);

    // A new name drops the least recently used entry: name-0002, not Genesis.
    await askAll(port, ["name-1001"]);
    await askAll(port, ["Genesis"]);
    expect(setlistFmSearches(h)).toHaveLength(1002);
    await askAll(port, ["name-0002"]);
    expect(setlistFmSearches(h)).toHaveLength(1003);
    expect(setlistFmSearches(h).at(-1)).toBe("name-0002");
  }, 60_000);

  it("AC-13: an entry's time is when its core call ended, not when its request arrived", async () => {
    const h = makeHarness();
    const held = heldSearch(() => json(200, genesisSearchPayload()));
    h.artistSearches.Genesis = held.search;
    const { port } = await watched(h);
    const first = openStream(port, suggestPath("Genesis"), A);
    await waitUntil(() => held.calls() === 1, "the setlist.fm search");
    h.clock.ms = T0 + 10 * MINUTE;
    held.release();
    expect((await bodyOf(first)).body).toStrictEqual(genesisAnswer());

    h.clock.ms = T0 + 69 * MINUTE;
    await h.get(suggestPath("Genesis"));
    expect(setlistFmSearches(h)).toHaveLength(1);
    h.clock.ms = T0 + 70 * MINUTE;
    await h.get(suggestPath("Genesis"));
    expect(setlistFmSearches(h)).toHaveLength(2);
  });
});

// ---------------------------------------------------------------- AC-14

describe("size (AC-14)", () => {
  it("AC-14: 1000 entries, name-0001 used again, then name-1001 → name-0002 (least recently used) is dropped; name-0001 is kept (K3)", async () => {
    const h = makeHarness({ env: { PLAYSET_SUGGEST_LIMIT: "100000" } });
    const { port } = await watched(h);
    const base = `http://127.0.0.1:${port}`;
    const ask = (name: string) => request(base).get(suggestPath(name)).set("X-Forwarded-For", A);
    const names = Array.from({ length: 1001 }, (_, i) => `name-${String(i + 1).padStart(4, "0")}`);

    // name-0001 and name-0002 are the two oldest; the other 998 follow in batches.
    await askAll(port, names.slice(0, 1));
    await askAll(port, names.slice(1, 2));
    await askAll(port, names.slice(2, 1000));
    expect(setlistFmSearches(h)).toHaveLength(1000);

    await ask("name-0001");
    expect(setlistFmSearches(h)).toHaveLength(1000);

    await ask("name-1001");
    expect(setlistFmSearches(h)).toHaveLength(1001);

    await ask("name-0002");
    expect(setlistFmSearches(h)).toHaveLength(1002);
    expect(setlistFmSearches(h).at(-1)).toBe("name-0002");

    await ask("name-0001");
    expect(setlistFmSearches(h)).toHaveLength(1002);
  }, 60_000);

  it("AC-14: an entry that is no longer fresh is never answered from, even just used", async () => {
    const h = makeHarness();
    h.artistSearches.Genesis = genesisSearchPayload();
    await h.get(suggestPath("Genesis"));
    h.clock.ms = T0 + 59 * MINUTE;
    await h.get(suggestPath("Genesis"));
    h.clock.ms = T0 + 60 * MINUTE + 1;
    await h.get(suggestPath("Genesis"));
    expect(setlistFmSearches(h)).toHaveLength(2);
  });
});

// ---------------------------------------------------------------- AC-15

describe("shared calls (AC-15)", () => {
  it("AC-15: A 'Genesis', then B 'genesis ' and A 'GENESIS' while it runs → 1 setlist.fm request, three S1 bodies; A counted twice, B once (K4)", async () => {
    const h = makeHarness({ env: { PLAYSET_SUGGEST_LIMIT: "2" } });
    const held = heldSearch(() => json(200, genesisSearchPayload()));
    h.artistSearches.Genesis = held.search;
    const server = await watched(h);
    const { port } = server;

    const first = openStream(port, suggestPath("Genesis"), A);
    await waitUntil(() => held.calls() === 1, "the setlist.fm search");
    const second = openStream(port, suggestPath("genesis "), B);
    const third = openStream(port, suggestPath("GENESIS"), A);
    await waitUntil(() => server.arrived() === 3, "the second and third requests");
    expect([first.ended(), second.ended(), third.ended()]).toEqual([false, false, false]);
    held.release();

    for (const stream of [first, second, third]) {
      expect(await bodyOf(stream)).toStrictEqual({ status: 200, body: genesisAnswer() });
    }
    expect(setlistFmSearches(h)).toEqual(["Genesis"]);

    expectE29(await h.get(suggestPath("Genesis"), A), 3600);
    expect((await h.get(suggestPath("Genesis"), B)).status).toBe(200);
    expectE29(await h.get(suggestPath("Genesis"), B), 3600);
  });

  it("AC-15, AC-9: the shared call answers 500 → all three get E-16, error logged once, nothing cached (K4)", async () => {
    const h = makeHarness();
    const held = heldSearch(() => json(500, { code: 500, status: "Internal Server Error" }));
    h.artistSearches.Genesis = held.search;
    const server = await watched(h);
    const { port } = server;

    const first = openStream(port, suggestPath("Genesis"), A);
    await waitUntil(() => held.calls() === 1, "the setlist.fm search");
    const second = openStream(port, suggestPath("genesis "), B);
    const third = openStream(port, suggestPath("GENESIS"), A);
    await waitUntil(() => server.arrived() === 3, "the second and third requests");
    expect([first.ended(), second.ended(), third.ended()]).toEqual([false, false, false]);
    held.release();

    const e16 = { error: { code: "UPSTREAM_UNAVAILABLE", message: "setlist.fm isn't answering right now.", hint: "Try again in a minute." } };
    for (const stream of [first, second, third]) expect(await bodyOf(stream)).toStrictEqual({ status: 502, body: e16 });
    expect(setlistFmSearches(h)).toEqual(["Genesis"]);
    expect(h.log.of("error")).toHaveLength(1);

    h.artistSearches.Genesis = genesisSearchPayload();
    const res = await h.get(suggestPath("Genesis"), C);
    expect(res.body).toStrictEqual(genesisAnswer());
    expect(setlistFmSearches(h)).toEqual(["Genesis", "Genesis"]);
  });

  it("AC-15: a request with another cache key runs its own core call while one is running", async () => {
    const h = makeHarness();
    const held = heldSearch(() => json(200, genesisSearchPayload()));
    h.artistSearches.Genesis = held.search;
    h.artistSearches["Arctic Monkeys"] = arcticMonkeysSearchPayload();
    const { port } = await watched(h);

    const genesis = openStream(port, suggestPath("Genesis"), A);
    await waitUntil(() => held.calls() === 1, "the setlist.fm search");
    const arctic = await request(`http://127.0.0.1:${port}`).get(suggestPath("Arctic Monkeys")).set("X-Forwarded-For", B);
    expect(arctic.body).toStrictEqual(arcticMonkeysAnswer());
    expect(genesis.ended()).toBe(false);
    held.release();
    expect((await bodyOf(genesis)).body).toStrictEqual(genesisAnswer());
    expect(setlistFmSearches(h)).toEqual(["Genesis", "Arctic Monkeys"]);
  });
});

describe("shared calls as Visitors come and go (AC-15, AC-16)", () => {
  it("AC-15, AC-16: A and B wait, B leaves, C joins, A leaves → the call runs on for C; C gets S1 and the entry is stored", async () => {
    const h = makeHarness();
    const held = heldSearch(() => json(200, genesisSearchPayload()));
    h.artistSearches.Genesis = held.search;
    const server = await watched(h);
    const { port } = server;

    const fromA = openStream(port, suggestPath("Genesis"), A);
    await waitUntil(() => held.calls() === 1, "the setlist.fm search");
    const fromB = openStream(port, suggestPath("genesis"), B);
    await waitUntil(() => server.arrived() === 2, "B's request");
    fromB.close();
    await waitUntil(() => server.closed() === 1, "B leaving");
    const fromC = openStream(port, suggestPath("GENESIS"), C);
    await waitUntil(() => server.arrived() === 3, "C's request");
    fromA.close();
    await waitUntil(() => server.closed() === 2, "A leaving");
    held.release();

    expect(await bodyOf(fromC)).toStrictEqual({ status: 200, body: genesisAnswer() });
    expect((await h.get(suggestPath("Genesis"), B)).body).toStrictEqual(genesisAnswer());
    expect(setlistFmSearches(h)).toEqual(["Genesis"]);
  });

  it("AC-15, AC-16: A and B wait, B leaves, C joins, A leaves, C leaves → only the last one leaving cancels the call; nothing stored", async () => {
    const h = makeHarness();
    const held = heldSearch(() => json(200, genesisSearchPayload()));
    h.artistSearches.Genesis = held.search;
    const server = await watched(h);
    const { port } = server;

    const fromA = openStream(port, suggestPath("Genesis"), A);
    await waitUntil(() => held.calls() === 1, "the setlist.fm search");
    const fromB = openStream(port, suggestPath("genesis"), B);
    await waitUntil(() => server.arrived() === 2, "B's request");
    fromB.close();
    await waitUntil(() => server.closed() === 1, "B leaving");
    const fromC = openStream(port, suggestPath("GENESIS"), C);
    await waitUntil(() => server.arrived() === 3, "C's request");
    fromA.close();
    await waitUntil(() => server.closed() === 2, "A leaving");
    fromC.close();
    await waitUntil(() => server.closed() === 3, "C leaving");
    held.release();
    await waitUntil(() => held.settled(), "the setlist.fm search to end");

    expect((await h.get(suggestPath("Genesis"), B)).body).toStrictEqual(genesisAnswer());
    expect(setlistFmSearches(h)).toEqual(["Genesis", "Genesis"]);
    expect(h.log.of("error")).toEqual([]);
    expect(h.log.of("warn")).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-16

describe("a Visitor who left (AC-16)", () => {
  it("AC-16: A asks 'radiohed' then closes → the core call is cancelled: no MusicBrainz request, nothing logged, nothing stored, A counted once (K5)", async () => {
    const h = makeHarness({ musicBrainz: true, env: { PLAYSET_SUGGEST_LIMIT: "2" } });
    const held = heldSearch(() => setlistFmNotFound());
    h.artistSearches.radiohed = held.search;
    h.musicBrainz.answers.push(radiohed, radiohed);
    const server = await watched(h);

    const left = openStream(server.port, suggestPath("radiohed"), A);
    await waitUntil(() => held.calls() === 1, "the setlist.fm search");
    left.close();
    await waitUntil(() => server.closed() === 1, "A leaving");
    held.release();
    await waitUntil(() => held.settled(), "the setlist.fm search to end");

    expect(h.musicBrainzRequests()).toEqual([]);
    expect(h.log.of("warn")).toEqual([]);
    expect(h.log.of("error")).toEqual([]);

    // Nothing was stored: a later request makes a new core call (and it counts as A's second).
    const again = await h.get(suggestPath("radiohed"), A);
    expect(again.body).toStrictEqual({ artists: RADIOHED_SUGGESTIONS });
    expect(setlistFmSearches(h)).toEqual(["radiohed", "radiohed"]);
    // Only the later call asked MusicBrainz: the cancelled one never did, not even after it was released.
    expect(h.musicBrainzRequests()).toHaveLength(1);
    expect(h.log.of("warn")).toEqual([]);
    expectE29(await h.get(suggestPath("radiohed"), A), 3600);
  });

  it("AC-16: A and B ask 'radiohed', A closes → the call runs on; B gets B1's suggestions and the entry is stored (K5)", async () => {
    const h = makeHarness({ musicBrainz: true });
    const held = heldSearch(() => setlistFmNotFound());
    h.artistSearches.radiohed = held.search;
    h.musicBrainz.answers.push(radiohed);
    const server = await watched(h);

    const fromA = openStream(server.port, suggestPath("radiohed"), A);
    await waitUntil(() => held.calls() === 1, "the setlist.fm search");
    const fromB = openStream(server.port, suggestPath("radiohed"), B);
    await waitUntil(() => server.arrived() === 2, "B's request");
    fromA.close();
    await waitUntil(() => server.closed() === 1, "A leaving");
    held.release();

    expect(await bodyOf(fromB)).toStrictEqual({ status: 200, body: { artists: RADIOHED_SUGGESTIONS } });
    expect(h.log.of("error")).toEqual([]);

    const cached = await h.get(suggestPath("radiohed"), C);
    expect(cached.body).toStrictEqual({ artists: RADIOHED_SUGGESTIONS });
    expect(setlistFmSearches(h)).toEqual(["radiohed"]);
    expect(h.musicBrainzRequests()).toHaveLength(1);
  });

  it("AC-16: a cancelled call stores nothing even when its setlist.fm answer arrives late; the next request makes a new core call", async () => {
    const h = makeHarness();
    const late = lateSearch(() => json(200, genesisSearchPayload()));
    h.artistSearches.Genesis = late.search;
    const server = await watched(h);
    const left = openStream(server.port, suggestPath("Genesis"), A);
    await waitUntil(() => late.calls() === 1, "the setlist.fm search");
    left.close();
    await waitUntil(() => server.closed() === 1, "A leaving");
    late.release();
    await waitUntil(() => late.answered(), "the late setlist.fm answer");
    const res = await h.get(suggestPath("Genesis"), B);
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual(genesisAnswer());
    expect(setlistFmSearches(h)).toEqual(["Genesis", "Genesis"]);
    expect(h.log.of("warn")).toEqual([]);
    expect(h.log.of("error")).toEqual([]);
  });
});
