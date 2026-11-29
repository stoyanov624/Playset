// The per-address suggestions limit (L1): PLAYSET_SUGGEST_LIMIT suggestions requests per Visitor
// address in a 60-minute window, counted on arrival (cache hits too), separate from every other limit.
import { describe, expect, it } from "vitest";
import { makeAdminHarness } from "./fixtures/admin";
import { expectCatalogueError } from "./fixtures/catalogue";
import { A, B, TODAY, expectNoLeaks, makeHarness } from "./fixtures/harness";
import {
  H_ID,
  H_URL,
  H_V1,
  H_V2,
  MADRID_ID,
  MADRID_VERSION,
  PEARL_JAM_MBID,
  SHARE_URL,
  arcticMonkeysSearchPayload,
  fixtureHv2,
  genesisAnswer,
  genesisSearchPayload,
  pearlJamPagePayload,
} from "./fixtures/setlists";
import { expectE29, setlistFmSearches, suggestPath } from "./fixtures/suggestions";

const at = (time: string) => `2026-11-28T${time}.000Z`;

// ---------------------------------------------------------------- AC-17

describe("the suggestions limit (AC-17)", () => {
  it("AC-17: L1 — limit 3: hits count, E-28 doesn't; the 4th from A → E-29 with Retry-After 1800; B unaffected; A again after the oldest leaves the window", async () => {
    const a = makeAdminHarness({ env: { PLAYSET_SUGGEST_LIMIT: "3" } });
    a.artistSearches.Genesis = genesisSearchPayload();
    a.artistSearches["Arctic Monkeys"] = arcticMonkeysSearchPayload();

    a.clock.set(at("14:00:00"));
    expect((await a.get(suggestPath("Genesis"), A)).body).toStrictEqual(genesisAnswer());
    a.clock.set(at("14:10:00"));
    expect((await a.get(suggestPath("Genesis"), A)).status).toBe(200);
    a.clock.set(at("14:20:00"));
    expect((await a.get("/api/artist-suggestions?name=A", A)).status).toBe(400);
    expect((await a.get(suggestPath("Arctic Monkeys"), A)).status).toBe(200);

    a.clock.set(at("14:30:00"));
    const refused = await a.get(suggestPath("Genesis"), A);
    expectE29(refused, 1800);
    expectNoLeaks(refused);
    expect((await a.get(suggestPath("Genesis"), B)).status).toBe(200);
    expect(setlistFmSearches(a)).toEqual(["Genesis", "Arctic Monkeys"]);

    a.clock.set(at("15:00:01"));
    expect((await a.get(suggestPath("Genesis"), A)).status).toBe(200);

    expect(a.hits.count(TODAY)).toBe(1);
    const admin = await a.loginAsHost();
    const status = await a.status(admin);
    expect((status.body as { rateLimitHitsToday: number }).rateLimitHitsToday).toBe(1);
  });

  it("AC-17: an over-limit request counts nothing: refused at 14:30, 14:45 and 14:59:59.5 (Retry-After 1800, 900, 1), admitted at 15:00:00.001 when the 14:00 one left", async () => {
    const h = makeHarness({ env: { PLAYSET_SUGGEST_LIMIT: "1" } });
    h.clock.set(at("14:00:00"));
    expect((await h.get(suggestPath("Genesis"))).status).toBe(200);
    h.clock.set(at("14:30:00"));
    expectE29(await h.get(suggestPath("Genesis")), 1800);
    h.clock.set(at("14:45:00"));
    expectE29(await h.get(suggestPath("Genesis")), 900);
    h.clock.ms = Date.parse(at("14:59:59")) + 500;
    expectE29(await h.get(suggestPath("Genesis")), 1);
    h.clock.ms = Date.parse(at("15:00:00")) + 1;
    expect((await h.get(suggestPath("Genesis"))).status).toBe(200);
    expect(h.hits.count(TODAY)).toBe(3);
  });

  it("AC-17: Retry-After rounds up to whole seconds and is at least 1", async () => {
    const h = makeHarness({ env: { PLAYSET_SUGGEST_LIMIT: "1" } });
    h.clock.set(at("14:00:00"));
    await h.get(suggestPath("Genesis"));
    h.clock.ms = Date.parse(at("14:30:00")) + 400;
    expectE29(await h.get(suggestPath("Genesis")), 1800);
    h.clock.ms = Date.parse(at("15:00:00")) - 1;
    expectE29(await h.get(suggestPath("Genesis")), 1);
  });

  it("AC-17: an error answer counts too: a setlist.fm 500 from A uses A's one request", async () => {
    const h = makeHarness({ env: { PLAYSET_SUGGEST_LIMIT: "1" } });
    h.artistSearches.Genesis = () => new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } });
    expectCatalogueError(await h.get(suggestPath("Genesis")), "E-16");
    expectE29(await h.get(suggestPath("Muse")), 3600);
  });

  it("AC-17: the default limit is 300 per address", async () => {
    const h = makeHarness();
    h.artistSearches.Genesis = genesisSearchPayload();
    expect((await h.get(suggestPath("Genesis"))).status).toBe(200);
    // The other 299 are cache hits, so they may arrive together.
    for (let batch = 0; batch < 299; batch += 50) {
      const answers = await Promise.all(
        Array.from({ length: Math.min(50, 299 - batch) }, () => h.get(suggestPath("Genesis"))),
      );
      expect(answers.map((r) => r.status)).toEqual(answers.map(() => 200));
    }
    expect(setlistFmSearches(h)).toEqual(["Genesis"]);
    expectE29(await h.get(suggestPath("Genesis")), 3600);
    expect((await h.get(suggestPath("Genesis"), B)).status).toBe(200);
  }, 30_000);
});

// ---------------------------------------------------------------- AC-18

describe("separate from the other limits (AC-18)", () => {
  it("AC-18: A at its suggestions limit still gets Search, the Setlist list, a Setlist link, a Setlist status and a preview", async () => {
    const h = makeHarness({ env: { PLAYSET_SUGGEST_LIMIT: "1" } });
    h.artistSearches.Genesis = genesisSearchPayload();
    h.setlistPages[`${PEARL_JAM_MBID}?p=1`] = pearlJamPagePayload();
    await h.get(suggestPath("Genesis"));
    expectE29(await h.get(suggestPath("Genesis")), 3600);

    const search = await h.get("/api/artists?name=Genesis");
    expect(search.status).toBe(200);
    expect(search.body).toStrictEqual(genesisAnswer());
    expect((await h.get(`/api/artists/${PEARL_JAM_MBID}/setlists`)).status).toBe(200);
    expect((await h.get(`/api/setlist-links?url=${encodeURIComponent(H_URL)}`)).status).toBe(200);
    expect((await h.get(`/api/setlists/${H_ID}`)).status).toBe(200);
    const preview = await h.getStream(`/api/setlists/${MADRID_ID}/preview`);
    expect(preview.status).toBe(200);
    expect(String(preview.headers["content-type"])).toMatch(/^text\/event-stream/);
  });

  it("AC-18: A at its preview limit (PLAYSET_PREVIEW_LIMIT=1) still gets suggestions", async () => {
    const h = makeHarness({ env: { PLAYSET_PREVIEW_LIMIT: "1" } });
    h.artistSearches.Genesis = genesisSearchPayload();
    expect((await h.getStream(`/api/setlists/${H_ID}/preview`)).status).toBe(200);
    expectCatalogueError(await h.get(`/api/setlists/${MADRID_ID}/preview`), "E-11", 3600);
    const res = await h.get(suggestPath("Genesis"));
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual(genesisAnswer());
  });

  it("AC-18: A at its suggestions limit still creates, then updates, the Setlist Playlist", async () => {
    const h = makeHarness({ env: { PLAYSET_SUGGEST_LIMIT: "1" } });
    h.artistSearches.Genesis = genesisSearchPayload();
    await h.get(suggestPath("Genesis"));
    expectE29(await h.get(suggestPath("Genesis")), 3600);

    const created = await h.post(`/api/setlists/${H_ID}/playlist`, { versionId: H_V1 });
    expect(created.status).toBe(200);
    expect(created.body).toStrictEqual({ url: SHARE_URL, status: "created" });

    h.setlists[H_ID] = fixtureHv2();
    const updated = await h.post(`/api/setlists/${H_ID}/playlist`, { versionId: H_V2 });
    expect(updated.status).toBe(200);
    expect(updated.body).toStrictEqual({ url: SHARE_URL, status: "updated" });
    expectE29(await h.get(suggestPath("Genesis")), 3600);
  });

  it("AC-18: A at its create/update limit (PLAYSET_CREATE_LIMIT=1) still gets suggestions", async () => {
    const h = makeHarness({ env: { PLAYSET_CREATE_LIMIT: "1", PLAYSET_SUGGEST_LIMIT: "2" } });
    h.artistSearches.Genesis = genesisSearchPayload();
    expect((await h.post(`/api/setlists/${H_ID}/playlist`, { versionId: H_V1 })).status).toBe(200);
    expectCatalogueError(await h.post(`/api/setlists/${MADRID_ID}/playlist`, { versionId: MADRID_VERSION }), "E-12", 3600);

    const res = await h.get(suggestPath("Genesis"));
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual(genesisAnswer());
    expect((await h.get(suggestPath("Genesis"))).status).toBe(200);
    expectE29(await h.get(suggestPath("Genesis")), 3600);
  });

  it("AC-18: Searches count nothing against the suggestions limit (limit 1, 5 Searches, then a suggestion → 200)", async () => {
    const h = makeHarness({ env: { PLAYSET_SUGGEST_LIMIT: "1" } });
    h.artistSearches.Genesis = genesisSearchPayload();
    for (let i = 0; i < 5; i++) expect((await h.get("/api/artists?name=Genesis")).status).toBe(200);
    expect((await h.get(suggestPath("Genesis"))).status).toBe(200);
  });

  it("AC-18: the suggestions windows live in memory: a new app starts with none", async () => {
    const first = makeHarness({ env: { PLAYSET_SUGGEST_LIMIT: "1" } });
    await first.get(suggestPath("Genesis"));
    expectE29(await first.get(suggestPath("Genesis")), 3600);
    const second = makeHarness({ env: { PLAYSET_SUGGEST_LIMIT: "1" } });
    expect((await second.get(suggestPath("Genesis"))).status).toBe(200);
  });
});
