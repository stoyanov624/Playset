// Every Artist candidate the server sends says where it came from (setlist.fm here), and the admin
// status lists the optional "MusicBrainz contact" setting as present only when the operator set a
// valid one (the contact is now read). setlist.fm is the routed fake behind the core's real services.
import { describe, expect, it } from "vitest";
import { adminStatusResponseSchema, artistsResponseSchema } from "../../../src/web/shared/index.js";
import { makeAdminHarness } from "./fixtures/admin";
import { expectContract, expectNoLeaks, makeHarness } from "./fixtures/harness";
import {
  arcticMonkeysSearchPayload,
  genesisSearchPayload,
  pearlJamSearchPayload,
  PEARL_JAM_MBID,
} from "./fixtures/setlists";

describe("GET /api/artists — every candidate's source", () => {
  it("AC-11: '  Genesis ' → 200 with every candidate in setlist.fm's order, each exactly name, mbid, disambiguation when given, and source setlistfm", async () => {
    const h = makeHarness();
    h.artistSearches.Genesis = genesisSearchPayload();
    const res = await h.get("/api/artists?name=%20%20Genesis%20");
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({
      artists: [
        { name: "Genesis", mbid: "8e3fcd7d-bda1-4ca0-b987-b8528d2ee74e", disambiguation: "English rock band", source: "setlistfm" },
        { name: "Genesis", mbid: "2f4b1c6e-0d3a-4e5b-8c7d-9e0f1a2b3c4d", disambiguation: "US psychedelic rock band", source: "setlistfm" },
        { name: "Genesis Owusu", mbid: "4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d", source: "setlistfm" },
      ],
    });
    expectContract(artistsResponseSchema, res.body);
    expectNoLeaks(res);
  });

  it("AC-11: an exact single match (the core's auto-pick) → every candidate with source setlistfm, and no autoPick in the body", async () => {
    const h = makeHarness();
    h.artistSearches["Arctic Monkeys"] = arcticMonkeysSearchPayload();
    const res = await h.get("/api/artists?name=Arctic%20Monkeys");
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({
      artists: [
        { name: "Arctic Monkeys", mbid: "ada7a83c-e3e1-40f1-93f9-3e73dbfd2c7c", source: "setlistfm" },
        { name: "Arctic Monkeys Tribute", mbid: "5b0c1a4e-2f0e-4f1a-9a77-1d2b3c4d5e6f", source: "setlistfm" },
        { name: "The Arctic Monkeys Experience", mbid: "7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f", source: "setlistfm" },
      ],
    });
    expect(res.text).not.toContain("autoPick");
    expectContract(artistsResponseSchema, res.body);
  });

  it("AC-11: the Host Account not connected → Pearl Jam and Pearl Jam Tribute, each with source setlistfm", async () => {
    const h = makeHarness({ host: { kind: "absent" } });
    h.artistSearches["Pearl Jam"] = pearlJamSearchPayload();
    const res = await h.get("/api/artists?name=Pearl%20Jam");
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({
      artists: [
        { name: "Pearl Jam", mbid: PEARL_JAM_MBID, source: "setlistfm" },
        { name: "Pearl Jam Tribute", mbid: "6c3b9f2e-1a4d-4e8b-9f0a-2b3c4d5e6f70", source: "setlistfm" },
      ],
    });
    expectContract(artistsResponseSchema, res.body);
  });

  it("AC-11: setlist.fm finds no Artist ('Xyzzq Nonexistent') → still 200 { artists: [] }", async () => {
    const h = makeHarness();
    const res = await h.get("/api/artists?name=Xyzzq%20Nonexistent");
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ artists: [] });
    expectContract(artistsResponseSchema, res.body);
  });
});

describe("GET /api/admin/status — MusicBrainz contact", () => {
  const FIVE_LABELS = [
    { name: "setlist.fm API key", present: true },
    { name: "Spotify client id", present: true },
    { name: "Host Account id", present: true },
    { name: "Cookie secret", present: true },
    { name: "MusicBrainz contact", present: false },
  ];

  it("AC-12: with PLAYSET_MUSICBRAINZ_CONTACT set → the 5 labels in contract order, MusicBrainz contact present last, no env name or value in the body", async () => {
    const a = makeAdminHarness({ env: { PLAYSET_MUSICBRAINZ_CONTACT: "ops@example.org" } });
    const admin = await a.loginAsHost();
    const res = await a.status(admin);
    expect(res.status).toBe(200);
    expectContract(adminStatusResponseSchema, res.body);
    expect((res.body as { config: unknown }).config).toStrictEqual([
      ...FIVE_LABELS.slice(0, 4),
      { name: "MusicBrainz contact", present: true },
    ]);
    expect(res.text).not.toContain("PLAYSET_MUSICBRAINZ_CONTACT");
    expect(res.text).not.toContain("ops@example.org");
  });

  it.each([
    ["an empty string", ""],
    ["only whitespace", "   "],
  ])("AC-12: with PLAYSET_MUSICBRAINZ_CONTACT set to %s → the same 5-label config, MusicBrainz contact missing", async (_why, contact) => {
    const a = makeAdminHarness({ env: { PLAYSET_MUSICBRAINZ_CONTACT: contact } });
    const admin = await a.loginAsHost();
    const res = await a.status(admin);
    expect(res.status).toBe(200);
    expectContract(adminStatusResponseSchema, res.body);
    expect((res.body as { config: unknown }).config).toStrictEqual(FIVE_LABELS);
    expect(res.text).not.toContain("PLAYSET_MUSICBRAINZ_CONTACT");
  });

  it("AC-12: without PLAYSET_MUSICBRAINZ_CONTACT → the same 5-label config", async () => {
    const a = makeAdminHarness();
    const admin = await a.loginAsHost();
    const res = await a.status(admin);
    expect(res.status).toBe(200);
    expectContract(adminStatusResponseSchema, res.body);
    expect((res.body as { config: unknown }).config).toStrictEqual(FIVE_LABELS);
    expect(res.text).not.toContain("PLAYSET_MUSICBRAINZ_CONTACT");
  });
});
