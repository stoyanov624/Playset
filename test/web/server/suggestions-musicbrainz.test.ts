// The MusicBrainz fallback outside the suggestions route (C3, A1, M1): the admin status reports
// whether the operator set a MusicBrainz contact, Search lists MusicBrainz candidates when setlist.fm
// has none, Search and suggestions never share answers, and the Setlist list of an Artist only
// MusicBrainz knows is empty, not NOT_FOUND.
import { describe, expect, it } from "vitest";
import { adminStatusResponseSchema, artistSetlistsResponseSchema, artistsResponseSchema } from "../../../src/web/shared/index.js";
import { makeAdminHarness } from "./fixtures/admin";
import { expectCatalogueError } from "./fixtures/catalogue";
import { A, expectContract, expectNoLeaks, makeHarness, networkFailure, setlistFmRateLimited } from "./fixtures/harness";
import { genesisAnswer, genesisSearchPayload } from "./fixtures/setlists";
import {
  MB_CONTACT,
  MUSE,
  RADIOHEAD_MBID,
  RADIOHED_SUGGESTIONS,
  musicBrainzBusy,
  musicBrainzNoHits,
  onlyRadiohead,
  radiohed,
  setlistFmSearch,
  setlistFmSearches,
  suggestPath,
} from "./fixtures/suggestions";

// ---------------------------------------------------------------- AC-5

const REQUIRED_PRESENT = [
  { name: "setlist.fm API key", present: true },
  { name: "Spotify client id", present: true },
  { name: "Host Account id", present: true },
  { name: "Cookie secret", present: true },
];

describe("admin status — MusicBrainz contact (AC-5)", () => {
  it("AC-5: PLAYSET_MUSICBRAINZ_CONTACT=ops@example.org → the 5 labels in order, MusicBrainz contact present last; no contact or env name in the body (C3)", async () => {
    const a = makeAdminHarness({ env: { PLAYSET_MUSICBRAINZ_CONTACT: "ops@example.org" } });
    const res = await a.status(await a.loginAsHost());
    expect(res.status).toBe(200);
    expectContract(adminStatusResponseSchema, res.body);
    expect((res.body as { config: unknown }).config).toStrictEqual([
      ...REQUIRED_PRESENT,
      { name: "MusicBrainz contact", present: true },
    ]);
    expect(res.text).not.toContain("ops@example.org");
    expect(res.text).not.toContain("PLAYSET_MUSICBRAINZ_CONTACT");
  });

  it("AC-5: an https contact is reported present and never sent", async () => {
    const a = makeAdminHarness({ env: { PLAYSET_MUSICBRAINZ_CONTACT: MB_CONTACT } });
    const res = await a.status(await a.loginAsHost());
    expect((res.body as { config: Array<{ name: string; present: boolean }> }).config.at(-1)).toStrictEqual({
      name: "MusicBrainz contact",
      present: true,
    });
    expect(res.text).not.toContain("example.org/playset");
  });

  it.each([
    ["not set", undefined],
    ["empty", ""],
    ["whitespace-only", "   "],
  ])("AC-5: contact %s → MusicBrainz contact present: false", async (_why, value) => {
    const a = makeAdminHarness(value === undefined ? {} : { env: { PLAYSET_MUSICBRAINZ_CONTACT: value } });
    const res = await a.status(await a.loginAsHost());
    expect(res.status).toBe(200);
    expectContract(adminStatusResponseSchema, res.body);
    expect((res.body as { config: unknown }).config).toStrictEqual([
      ...REQUIRED_PRESENT,
      { name: "MusicBrainz contact", present: false },
    ]);
    expect(res.text).not.toContain("PLAYSET_MUSICBRAINZ_CONTACT");
  });
});

// ---------------------------------------------------------------- AC-20

describe("Search with MusicBrainz candidates (AC-20)", () => {
  it("AC-20: radiohed, setlist.fm 404, MusicBrainz B1 → 200 with B1's three as source musicbrainz, in order, no autoPick (A1)", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.musicBrainz.answers.push(radiohed);
    const res = await h.get("/api/artists?name=radiohed");
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ artists: RADIOHED_SUGGESTIONS });
    expectContract(artistsResponseSchema, res.body);
    expect(res.text).not.toContain("autoPick");
    expect(res.text).not.toContain("score");
    expect(res.text).not.toContain("example.org/playset");
    expectNoLeaks(res);
  });

  it("AC-20: radiohead, MusicBrainz's only hit an exact name match (score 100) → still the list, no autoPick (A1)", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.musicBrainz.answers.push(onlyRadiohead);
    const res = await h.get("/api/artists?name=radiohead");
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ artists: [{ name: "Radiohead", mbid: RADIOHEAD_MBID, source: "musicbrainz" }] });
    expect(res.text).not.toContain("autoPick");
  });

  it.each([
    ["busy (503)", musicBrainzBusy],
    ["a network failure", networkFailure],
    ["no hit kept", musicBrainzNoHits],
  ])("AC-20: MusicBrainz %s → 200 { artists: [] } as before", async (_why, mb) => {
    const h = makeHarness({ musicBrainz: true });
    h.musicBrainz.answers.push(mb);
    const res = await h.get("/api/artists?name=radiohed");
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ artists: [] });
    expect(h.log.of("error")).toEqual([]);
  });

  it("AC-20: services without MusicBrainz → 200 { artists: [] }, 0 MusicBrainz requests", async () => {
    const h = makeHarness();
    const res = await h.get("/api/artists?name=radiohed");
    expect(res.body).toStrictEqual({ artists: [] });
    expect(h.musicBrainzRequests()).toEqual([]);
  });

  it("AC-20: Genesis (setlist.fm has it) → PRD 0022's Genesis answer, 0 MusicBrainz requests", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.artistSearches.Genesis = genesisSearchPayload();
    const res = await h.get("/api/artists?name=Genesis");
    expect(res.body).toStrictEqual(genesisAnswer());
    expect(h.musicBrainzRequests()).toEqual([]);
  });

  it("AC-20: Search keeps its error mapping (E-1, E-14, E-16) and has no per-address limit", async () => {
    const h = makeHarness({ musicBrainz: true, env: { PLAYSET_SUGGEST_LIMIT: "1" } });
    expectCatalogueError(await h.get("/api/artists?name="), "E-1");
    h.artistSearches.Pearl = setlistFmRateLimited;
    expectCatalogueError(await h.get("/api/artists?name=Pearl"), "E-14");
    h.artistSearches.Muse = networkFailure;
    expectCatalogueError(await h.get("/api/artists?name=Muse"), "E-16");
  });
});

// ---------------------------------------------------------------- AC-21

describe("Search and suggestions don't share answers (AC-21)", () => {
  it("AC-21: suggestions for Genesis cached, then Search for Genesis → a second setlist.fm request (A1)", async () => {
    const h = makeHarness({ musicBrainz: true });
    h.artistSearches.Genesis = genesisSearchPayload();
    expect((await h.get(suggestPath("Genesis"))).status).toBe(200);
    expect(setlistFmSearches(h)).toEqual(["Genesis"]);
    const search = await h.get("/api/artists?name=Genesis");
    expect(search.body).toStrictEqual(genesisAnswer());
    expect(setlistFmSearches(h)).toEqual(["Genesis", "Genesis"]);
  });

  it("AC-21: Search for Muse, then suggestions for Muse → a new setlist.fm request (Search stores nothing in the suggestion cache)", async () => {
    const h = makeHarness();
    h.artistSearches.Muse = setlistFmSearch([MUSE]);
    expect((await h.get("/api/artists?name=Muse")).body).toStrictEqual({ artists: [{ ...MUSE, source: "setlistfm" }] });
    const suggested = await h.get(suggestPath("Muse"));
    expect(suggested.body).toStrictEqual({ artists: [{ ...MUSE, source: "setlistfm" }] });
    expect(setlistFmSearches(h)).toEqual(["Muse", "Muse"]);
  });

  it("AC-21: with PLAYSET_SUGGEST_LIMIT=1, 5 Searches from A, then one suggestions request from A → 200", async () => {
    const h = makeHarness({ env: { PLAYSET_SUGGEST_LIMIT: "1" } });
    h.artistSearches.Genesis = genesisSearchPayload();
    for (let i = 0; i < 5; i++) expect((await h.get("/api/artists?name=Genesis", A)).status).toBe(200);
    expect((await h.get(suggestPath("Genesis"), A)).status).toBe(200);
  });
});

// ---------------------------------------------------------------- AC-22

describe("the Setlist list of an Artist only MusicBrainz knows (AC-22)", () => {
  it("AC-22: an upper-case mbid setlist.fm answers 404 for → 200 with no Setlists and hasMore false; no warning or error (M1)", async () => {
    const h = makeHarness({ musicBrainz: true });
    const res = await h.get("/api/artists/7E2A9C10-4B3D-4E5F-9A6B-1C2D3E4F5A6B/setlists");
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({
      artist: { mbid: "7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b" },
      setlists: [],
      hasMore: false,
    });
    expectContract(artistSetlistsResponseSchema, res.body);
    expect(h.setlistFmRequests().map((r) => `${r.url.pathname}${r.url.search}`)).toEqual([
      "/rest/1.0/artist/7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b/setlists?p=1",
    ]);
    expect(h.log.of("warn")).toEqual([]);
    expect(h.log.of("error")).toEqual([]);
    expect(res.text).not.toContain("NOT_FOUND");
  });
});
