// Medley parts and "+" titles through the steps the web calls: prepare a Setlist (with a keep-Tape
// decision) and preview its Matches. Ported from the whole-run medley and "+" tests (PRD 0008 P1
// revisited by PRD 0010, P2; PRD 0010 AC-5, AC-6), keeping their examples and Tape answers.
// The "&" search for a "+" title (PRD 0010 AC-13) runs on the real services over a fake Spotify.
// No network.
import { describe, expect, it, vi } from "vitest";
import {
  createMemorySettingsStore,
  createRunServices,
  type Match,
  type MatchOutcome,
  type Performance,
  type SetlistFmSetlist,
} from "../../src/core/index.js";
import { prepareSetlist, previewMatches } from "../../src/core/run/index.js";
import { P1_URIS, fixtureMOutcomes, fixtureR, makeFakeServices, match, type MatchSpec } from "./fixtures/fake-services";
import { json, makeFakeClock, makeRoutedFetch, searchPayload, spotifyTrack, type Route } from "./fixtures/real-service-fakes";
import { nirvanaTacoma, withSongs } from "./fixtures/incomplete-setlists";
import { FIXTURE_M_PLAYLIST_NAME, fixtureA, fixtureM, withFixtureAShow } from "./fixtures/setlists";

const ACCESS_TOKEN = "BQD-test-token";

interface Progress {
  n: number;
  total: number;
  performance: Performance;
}

interface Row {
  number: number;
  performance: Performance;
  outcome: MatchOutcome;
}

/** A keep-Tape decision that answers from a list and records every Tape it was asked about. */
function decision(answers: boolean[]) {
  const asked: Performance[] = [];
  const queue = [...answers];
  const keepTape = vi.fn(async (tape: Performance) => {
    asked.push({ ...tape });
    const next = queue.shift();
    if (next === undefined) throw new Error(`unexpected keep-Tape question for "${tape.title}"`);
    return next;
  });
  return { keepTape, asked };
}

/** Prepares `setlist` with the given Tape answers and previews it on fake Match searches. */
async function prepareAndPreview(setlist: SetlistFmSetlist, tapeAnswers: boolean[], outcomes: Record<string, MatchSpec>) {
  const d = decision(tapeAnswers);
  const prepared = await prepareSetlist(setlist, { keepTape: d.keepTape });
  const fake = makeFakeServices({ setlist, outcomes });
  const progress: Progress[] = [];
  const preview = await previewMatches(fake.services, prepared, ACCESS_TOKEN, {
    onProgress: (p: Progress) => void progress.push({ ...p }),
  });
  return { prepared, preview, asked: d.asked, searched: fake.calls.findMatch.map((c) => c.performance), progress };
}

const rowsOf = (rows: Row[]) => rows.map((r) => [r.number, r.performance.title, r.performance.medley]);
const missesOf = (misses: unknown[]) =>
  (misses as Array<{ title: string; artist: string; originalArtist?: string }>).map((m) => [m.title, m.artist, m.originalArtist]);

/** P1 revisited: the 12 kept Performances of Fixture M (Astronomy Domine left out), in played order. */
const P1_KEPT_TITLES = [
  "Interstellar Overdrive",
  "Release",
  "Daughter",
  "W.M.A.",
  "Even Flow + Alive",
  "Black",
  "Jeremy",
  "Love/Hate",
  "Baba O'Riley",
  "Won't Get Fooled Again",
  "Black",
  "Porch + Yellow Ledbetter",
];

// ---------------------------------------------------------------- AC-4 (M1, M2)

describe("medley rows in the preview — Fixture M, P1 revisited (M1)", () => {
  it("AC-4: the keep-Tape decision is asked for each Tape part in played order, with its title and Original Artist", async () => {
    const t = await prepareAndPreview(fixtureM(), [true, false], fixtureMOutcomes);
    expect(t.asked.map((p) => [p.title, p.originalArtist])).toEqual([
      ["Interstellar Overdrive", "Pink Floyd"],
      ["Astronomy Domine", "Pink Floyd"],
    ]);
  });

  it("AC-4: each preview row carries its Performance's medley name, or none, numbered 1 to 12 in played order", async () => {
    const t = await prepareAndPreview(fixtureM(), [true, false], fixtureMOutcomes);
    expect(rowsOf(t.preview.rows)).toEqual([
      [1, "Interstellar Overdrive", "Interstellar Overdrive / Astronomy Domine"],
      [2, "Release", undefined],
      [3, "Daughter", "Daughter / W.M.A."],
      [4, "W.M.A.", "Daughter / W.M.A."],
      [5, "Even Flow + Alive", "Even Flow + Alive / Black"],
      [6, "Black", "Even Flow + Alive / Black"],
      [7, "Jeremy", "Jeremy"],
      [8, "Love/Hate", undefined],
      [9, "Baba O'Riley", "Baba O'Riley / Won't Get Fooled Again"],
      [10, "Won't Get Fooled Again", "Baba O'Riley / Won't Get Fooled Again"],
      [11, "Black", undefined],
      [12, "Porch + Yellow Ledbetter", "Porch + Yellow Ledbetter"],
    ]);
    // a song that is not a medley carries no medley name at all
    for (const i of [1, 7, 10]) expect(t.preview.rows[i]!.performance.medley).toBeUndefined();
  });

  it("AC-4: each part is its own Match search and its own progress step: 12 searches, progress 1 of 12 … 12 of 12", async () => {
    const t = await prepareAndPreview(fixtureM(), [true, false], fixtureMOutcomes);
    expect(t.searched.map((p) => p.title)).toEqual(P1_KEPT_TITLES);
    expect(t.progress.map((p) => [p.n, p.total, p.performance.title])).toEqual(
      P1_KEPT_TITLES.map((title, i) => [i + 1, 12, title]),
    );
    expect(t.preview.rows.map((r: Row) => r.performance)).toEqual(t.prepared.keptPerformances);
  });

  it("AC-4: Matches and Misses are counted per part: 9 Matches in played order (Black twice), Misses Even Flow + Alive, Love/Hate, Porch + Yellow Ledbetter", async () => {
    const t = await prepareAndPreview(fixtureM(), [true, false], fixtureMOutcomes);
    expect(t.preview.playlistName).toBe(FIXTURE_M_PLAYLIST_NAME);
    expect(t.preview.matches.map((m: Match) => m.uri)).toEqual(P1_URIS);
    expect(missesOf(t.preview.misses)).toEqual([
      ["Even Flow + Alive", "Pearl Jam", undefined],
      ["Love/Hate", "Pearl Jam", undefined],
      ["Porch + Yellow Ledbetter", "Pearl Jam", undefined],
    ]);
  });
});

describe("medley rows in the preview — Fixture A's medley parts (M2)", () => {
  it("AC-4: rows 6 to 10 of Fixture A (Yes to I Want It All, No to Mr. Blue Sky) carry their medley names", async () => {
    const t = await prepareAndPreview(fixtureA(), [true, false], fixtureR);
    expect(t.asked.map((p) => p.title)).toEqual(["I Want It All", "Mr. Blue Sky"]);
    expect(rowsOf(t.preview.rows.slice(5, 10))).toEqual([
      [6, "Mardy Bum", undefined],
      [7, "Teddy Picker", "Teddy Picker / Crying Lightning"],
      [8, "Crying Lightning", "Teddy Picker / Crying Lightning"],
      [9, "Cornerstone", "Cornerstone"],
      [10, "I Wanna Be Yours", undefined],
    ]);
  });
});

// ---------------------------------------------------------------- AC-5 (M1, M3)

describe("medleys never in the not-added list (M1, M3)", () => {
  it("AC-5: keep Interstellar Overdrive, leave out Astronomy Domine → not added: the left-out Tape part, then the snippet, in played order", async () => {
    const t = await prepareAndPreview(fixtureM(), [true, false], fixtureMOutcomes);
    expect(t.prepared.notAdded).toEqual([
      { name: "Astronomy Domine", reason: "tape" },
      { name: "Kashmir / Whole Lotta Love", reason: "snippet" },
    ]);
  });

  it("AC-5: every Tape left out → each Tape part listed on its own, then the snippet once under its raw name; neither part is searched", async () => {
    const t = await prepareAndPreview(fixtureM(), [false, false], fixtureMOutcomes);
    expect(t.prepared.notAdded).toEqual([
      { name: "Interstellar Overdrive", reason: "tape" },
      { name: "Astronomy Domine", reason: "tape" },
      { name: "Kashmir / Whole Lotta Love", reason: "snippet" },
    ]);
    const searched = t.searched.map((p) => p.title);
    expect(searched).not.toContain("Interstellar Overdrive");
    expect(searched).not.toContain("Astronomy Domine");
  });

  it("AC-5: every Tape kept → not added only the snippet; row 2 is Astronomy Domine, a Tape with Original Artist Pink Floyd and its medley name", async () => {
    const t = await prepareAndPreview(fixtureM(), [true, true], fixtureMOutcomes);
    expect(t.prepared.notAdded).toEqual([{ name: "Kashmir / Whole Lotta Love", reason: "snippet" }]);
    const row2 = t.preview.rows[1] as Row;
    expect(row2.number).toBe(2);
    expect(row2.performance).toMatchObject({
      title: "Astronomy Domine",
      isTape: true,
      originalArtist: "Pink Floyd",
      medley: "Interstellar Overdrive / Astronomy Domine",
    });
  });

  it("AC-5: No then Yes → the first two searches are Astronomy Domine (position 2) and Release (3); Interstellar Overdrive is the first not-added entry", async () => {
    const t = await prepareAndPreview(fixtureM(), [false, true], fixtureMOutcomes);
    expect(t.searched.slice(0, 2).map((p) => [p.position, p.title])).toEqual([
      [2, "Astronomy Domine"],
      [3, "Release"],
    ]);
    expect(t.prepared.notAdded[0]).toEqual({ name: "Interstellar Overdrive", reason: "tape" });
  });

  it("AC-5: no not-added entry ever names a medley as its reason (Fixture M with every Tape answer, Fixture A, the Nirvana Unknown Song)", async () => {
    const variants = [
      await prepareAndPreview(fixtureM(), [true, false], fixtureMOutcomes),
      await prepareAndPreview(fixtureM(), [false, false], fixtureMOutcomes),
      await prepareAndPreview(fixtureM(), [true, true], fixtureMOutcomes),
      await prepareAndPreview(fixtureA(), [true, false], fixtureR),
      await prepareAndPreview(nirvanaTacoma(), [], {}),
    ];
    const seen = new Set<string>();
    for (const t of variants) {
      const reasons = t.prepared.notAdded.map((n: { reason: string }) => n.reason);
      expect(reasons).not.toContain("medley");
      for (const reason of reasons) {
        expect(["tape", "snippet", "unknown"]).toContain(reason);
        seen.add(reason);
      }
    }
    // the guard is not vacuous: Tape, snippet and Unknown Song entries all occur, and still no medley
    expect([...seen].sort()).toEqual(["snippet", "tape", "unknown"]);
  });

  it("AC-5: a \"+\" song and an info-only medley only (M3) → both kept, the not-added list is empty, the decision is never asked", async () => {
    const setlist = withFixtureAShow({
      set: [{ song: [{ name: "Dead Star + In Your World" }, { name: "Hysteria", info: "Medley" }] }],
    });
    const d = decision([]);
    const prepared = await prepareSetlist(setlist, { keepTape: d.keepTape });
    expect(prepared.keptPerformances.map((p: Performance) => p.title)).toEqual(["Dead Star + In Your World", "Hysteria"]);
    expect(prepared.notAdded).toEqual([]);
    expect(d.keepTape).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- AC-6 (P1)

/** Fixture M's Show with a "+" Tape, a "+" song, a "+" info-only medley and a " / " medley with a "+" part. */
function plusSetlist(): SetlistFmSetlist {
  return withSongs(fixtureM(), [
    { name: "Intro + Release", tape: true },
    { name: "Love + Hate" },
    { name: "Porch + Yellow Ledbetter", info: "Medley" },
    { name: "Dumpweed / M+M's" },
  ]);
}

const plusOutcomes: Record<string, MatchSpec> = {
  "Intro + Release": match("2aaaaaaaaaaaaaaaaaaaaa", "Intro + Release", "Pearl Jam", "Some Album"),
  "Love + Hate": match("1kLqvSbhE2uUuS5WkzYcXy", "Love & Hate", "Pearl Jam", "Love & Hate"),
  "Porch + Yellow Ledbetter": "miss",
  Dumpweed: match("3bbbbbbbbbbbbbbbbbbbbb", "Dumpweed", "Pearl Jam", "Some Album"),
  "M+M's": match("6gLqSwvK3pRzzWZGOS3e4W", "M&M's", "Pearl Jam", "Cheshire Cat"),
};

describe('"+" titles are never split (P1)', () => {
  it("AC-6: keeping the \"+\" Tape → the decision is asked exactly once, for \"Intro + Release\" under its full title", async () => {
    const t = await prepareAndPreview(plusSetlist(), [true], plusOutcomes);
    expect(t.asked.map((p) => [p.title, p.isTape])).toEqual([["Intro + Release", true]]);
  });

  it("AC-6: a \"+\" song's row shows its full title and no medley name; a \"+\" info-only medley carries its own title; a \" / \" medley splits only at \" / \"", async () => {
    const t = await prepareAndPreview(plusSetlist(), [true], plusOutcomes);
    expect(rowsOf(t.preview.rows)).toEqual([
      [1, "Intro + Release", undefined],
      [2, "Love + Hate", undefined],
      [3, "Porch + Yellow Ledbetter", "Porch + Yellow Ledbetter"],
      [4, "Dumpweed", "Dumpweed / M+M's"],
      [5, "M+M's", "Dumpweed / M+M's"],
    ]);
  });

  it("AC-6: every count counts a \"+\" song once: 5 kept, 5 searches, progress 1 of 5 … 5 of 5, 4 Matches, 1 Miss", async () => {
    const t = await prepareAndPreview(plusSetlist(), [true], plusOutcomes);
    expect(t.prepared.keptPerformances).toHaveLength(5);
    expect(t.searched.map((p) => p.title)).toEqual(["Intro + Release", "Love + Hate", "Porch + Yellow Ledbetter", "Dumpweed", "M+M's"]);
    expect(t.progress.map((p) => [p.n, p.total, p.performance.title])).toEqual([
      [1, 5, "Intro + Release"],
      [2, 5, "Love + Hate"],
      [3, 5, "Porch + Yellow Ledbetter"],
      [4, 5, "Dumpweed"],
      [5, 5, "M+M's"],
    ]);
    expect(t.preview.matches.map((m: Match) => m.uri)).toEqual([
      "spotify:track:2aaaaaaaaaaaaaaaaaaaaa",
      "spotify:track:1kLqvSbhE2uUuS5WkzYcXy",
      "spotify:track:3bbbbbbbbbbbbbbbbbbbbb",
      "spotify:track:6gLqSwvK3pRzzWZGOS3e4W",
    ]);
    expect(missesOf(t.preview.misses).map(([title, artist]) => [title, artist])).toEqual([["Porch + Yellow Ledbetter", "Pearl Jam"]]);
  });

  it("AC-6: leaving out the \"+\" Tape → listed once in the not-added list under its full title, and never searched, neither whole nor in pieces", async () => {
    const t = await prepareAndPreview(plusSetlist(), [false], plusOutcomes);
    expect(t.asked.map((p) => p.title)).toEqual(["Intro + Release"]);
    expect(t.prepared.notAdded).toEqual([{ name: "Intro + Release", reason: "tape" }]);
    const searched = t.searched.map((p) => p.title);
    for (const title of ["Intro + Release", "Intro", "Release"]) expect(searched).not.toContain(title);
    expect(t.prepared.keptPerformances).toHaveLength(4);
    expect(searched).toEqual(["Love + Hate", "Porch + Yellow Ledbetter", "Dumpweed", "M+M's"]);
    expect(rowsOf(t.preview.rows)).toEqual([
      [1, "Love + Hate", undefined],
      [2, "Porch + Yellow Ledbetter", "Porch + Yellow Ledbetter"],
      [3, "Dumpweed", "Dumpweed / M+M's"],
      [4, "M+M's", "Dumpweed / M+M's"],
    ]);
    expect(t.progress.map((p) => [p.n, p.total])).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ]);
    expect(t.preview.matches).toHaveLength(3);
    expect(missesOf(t.preview.misses).map(([title]) => title)).toEqual(["Porch + Yellow Ledbetter"]);
  });
});

// ---------------------------------------------------------------- AC-7 (P2)

const PEARL_JAM_MBID = "83b9cbe7-9857-49e2-ab8e-b57b01038103";

/** Fixture M's Show with one song. */
function oneSongSetlist(name: string, extra: Record<string, unknown> = {}): SetlistFmSetlist {
  return withSongs(fixtureM(), [{ name, ...extra }], { artist: { mbid: PEARL_JAM_MBID, name: "Pearl Jam" } });
}

/** The real services the core builds, over a fake Spotify search that answers by the decoded `q`. */
function realSpotifySearch(answers: Record<string, ReturnType<typeof searchPayload>>) {
  const clock = makeFakeClock();
  const route: Route = (request) => {
    if (request.url.origin + request.url.pathname !== "https://api.spotify.com/v1/search") {
      return json(404, { error: { status: 404, message: "fake Spotify: unexpected request" } });
    }
    const q = request.url.searchParams.get("q") ?? "";
    return json(200, answers[q] ?? searchPayload());
  };
  const http = makeRoutedFetch(route, clock);
  const services = createRunServices({
    fetch: http.fetch,
    sleep: clock.sleep,
    now: clock.now,
    settings: createMemorySettingsStore(),
  });
  const searches = () => http.requests.filter((r) => r.url.pathname === "/v1/search");
  return { services, http, searches };
}

describe('the extra "&" search for a "+" title, on the real services (P2)', () => {
  it("AC-7: \"Love + Hate\" with no verifying track from the filtered query or the plain-text retry → one more search with \"&\"; its track is the row's Match", async () => {
    const spotify = realSpotifySearch({
      'track:"Love + Hate" artist:"Pearl Jam"': searchPayload(),
      "Love + Hate Pearl Jam": searchPayload(spotifyTrack("0aBcDeFgHiJkLmNoPqRsTu", "Cold Little Heart", "Pearl Jam", "Lightning Bolt")),
      'track:"Love & Hate" artist:"Pearl Jam"': searchPayload(
        spotifyTrack("1kLqvSbhE2uUuS5WkzYcXy", "Love & Hate", "Pearl Jam", "Love & Hate"),
      ),
    });
    const prepared = await prepareSetlist(oneSongSetlist("Love + Hate"), { keepTape: decision([]).keepTape });
    const preview = await previewMatches(spotify.services, prepared, ACCESS_TOKEN, { onProgress: () => {} });

    expect(spotify.searches().map((r) => r.url.searchParams.get("q"))).toEqual([
      'track:"Love + Hate" artist:"Pearl Jam"',
      "Love + Hate Pearl Jam",
      'track:"Love & Hate" artist:"Pearl Jam"',
    ]);
    for (const request of spotify.searches()) {
      expect(request.url.searchParams.get("limit")).toBe("10");
      expect(request.headers.get("Authorization")).toBe(`Bearer ${ACCESS_TOKEN}`);
    }
    expect(spotify.searches()[1]!.url.searchParams.get("q")).toContain("+");
    expect(spotify.searches()[2]!.url.searchParams.get("q")).toContain("&");
    expect(spotify.http.requests).toHaveLength(3);

    const row = preview.rows[0] as Row;
    expect(row.number).toBe(1);
    expect(row.performance.title).toBe("Love + Hate");
    expect(row.outcome).toMatchObject({ kind: "match", uri: "spotify:track:1kLqvSbhE2uUuS5WkzYcXy", name: "Love & Hate" });
    expect(preview.matches.map((m: Match) => m.uri)).toEqual(["spotify:track:1kLqvSbhE2uUuS5WkzYcXy"]);
    expect(preview.misses).toEqual([]);
  });

  it("AC-7: a title with three \"+\" → the \"&\" search replaces every \"+\", not only the first; its track is the Match", async () => {
    const spotify = realSpotifySearch({
      'track:"Love & Peace & War & Hate" artist:"Pearl Jam"': searchPayload(
        spotifyTrack("4cDeFgHiJkLmNoPqRsTuVw", "Love & Peace & War & Hate", "Pearl Jam", "Lost Dogs"),
      ),
    });
    const prepared = await prepareSetlist(oneSongSetlist("Love + Peace + War + Hate"), { keepTape: decision([]).keepTape });
    const preview = await previewMatches(spotify.services, prepared, ACCESS_TOKEN, { onProgress: () => {} });

    expect(spotify.searches().map((r) => r.url.searchParams.get("q"))).toEqual([
      'track:"Love + Peace + War + Hate" artist:"Pearl Jam"',
      "Love + Peace + War + Hate Pearl Jam",
      'track:"Love & Peace & War & Hate" artist:"Pearl Jam"',
    ]);
    expect(spotify.searches()[2]!.url.searchParams.get("q")).not.toContain("+");
    expect(preview.matches.map((m: Match) => m.uri)).toEqual(["spotify:track:4cDeFgHiJkLmNoPqRsTuVw"]);
    expect(preview.misses).toEqual([]);
  });

  it("AC-7: \"Love + Hate\" with the \"&\" search empty too → exactly 3 searches (no fourth), a Miss", async () => {
    const spotify = realSpotifySearch({});
    const prepared = await prepareSetlist(oneSongSetlist("Love + Hate"), { keepTape: decision([]).keepTape });
    const preview = await previewMatches(spotify.services, prepared, ACCESS_TOKEN, { onProgress: () => {} });

    expect(spotify.searches().map((r) => r.url.searchParams.get("q"))).toEqual([
      'track:"Love + Hate" artist:"Pearl Jam"',
      "Love + Hate Pearl Jam",
      'track:"Love & Hate" artist:"Pearl Jam"',
    ]);
    expect(spotify.http.requests).toHaveLength(3);
    expect((preview.rows[0] as Row).outcome.kind).toBe("miss");
    expect(preview.matches).toEqual([]);
    expect(missesOf(preview.misses)).toEqual([["Love + Hate", "Pearl Jam", undefined]]);
  });

  it("AC-7: a \"+\" Cover → the \"&\" search is sent once per target artist: three searches for the Artist, then three for the Original Artist, whose \"&\" track is the Match", async () => {
    const spotify = realSpotifySearch({
      'track:"Love & Hate" artist:"The Cure"': searchPayload(
        spotifyTrack("5dEfGhIjKlMnOpQrStUvWx", "Love & Hate", "The Cure", "Wild Mood Swings"),
      ),
    });
    const prepared = await prepareSetlist(oneSongSetlist("Love + Hate", { cover: { name: "The Cure" } }), {
      keepTape: decision([]).keepTape,
    });
    expect(prepared.keptPerformances.map((p: Performance) => [p.title, p.artist, p.originalArtist])).toEqual([
      ["Love + Hate", "Pearl Jam", "The Cure"],
    ]);
    const preview = await previewMatches(spotify.services, prepared, ACCESS_TOKEN, { onProgress: () => {} });

    expect(spotify.searches().map((r) => r.url.searchParams.get("q"))).toEqual([
      'track:"Love + Hate" artist:"Pearl Jam"',
      "Love + Hate Pearl Jam",
      'track:"Love & Hate" artist:"Pearl Jam"',
      'track:"Love + Hate" artist:"The Cure"',
      "Love + Hate The Cure",
      'track:"Love & Hate" artist:"The Cure"',
    ]);
    expect(preview.matches.map((m: Match) => m.uri)).toEqual(["spotify:track:5dEfGhIjKlMnOpQrStUvWx"]);
    expect(preview.misses).toEqual([]);
  });

  it("AC-7: \"Love/Hate\" (no \"+\") with every search empty → exactly 2 searches, no \"&\" search, a Miss", async () => {
    const spotify = realSpotifySearch({});
    const prepared = await prepareSetlist(oneSongSetlist("Love/Hate"), { keepTape: decision([]).keepTape });
    const preview = await previewMatches(spotify.services, prepared, ACCESS_TOKEN, { onProgress: () => {} });

    expect(spotify.searches().map((r) => r.url.searchParams.get("q"))).toEqual([
      'track:"Love/Hate" artist:"Pearl Jam"',
      "Love/Hate Pearl Jam",
    ]);
    for (const request of spotify.searches()) expect(request.url.searchParams.get("q")).not.toContain("&");
    expect((preview.rows[0] as Row).outcome.kind).toBe("miss");
    expect(preview.matches).toEqual([]);
    expect(missesOf(preview.misses).map(([title, artist]) => [title, artist])).toEqual([["Love/Hate", "Pearl Jam"]]);
  });
});
