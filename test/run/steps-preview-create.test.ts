// The preview step (AC-15 to AC-17). Spotify is a fake: either the run's fake services or a
// hand-made services object with only the needed service. No network.
import { getEventListeners } from "node:events";
import { describe, expect, it } from "vitest";
import {
  RunCancelledError,
  type Match,
  type MatchOutcome,
  type Performance,
} from "../../src/core/index.js";
import { prepareSetlist, previewMatches, type RunServices } from "../../src/core/run/index.js";
import { captureError, deferred, flush, within, type Deferred } from "./fixtures/call-recorder";
import { makeFakeServices, match, type MatchSpec } from "./fixtures/fake-services";
import {
  NIRVANA_KEPT_TITLES,
  NIRVANA_PLAYLIST_NAME,
  NIRVANA_URIS,
  PORTLAND_PLAYLIST_NAME,
  PORTLAND_URIS,
  nirvanaOutcomes,
  nirvanaTacoma,
  pearlJamOutcomes,
  pearlJamPortland,
  portlandOnlyUnknownSongs,
  withSongs,
} from "./fixtures/incomplete-setlists";
import type { SetlistFmSetlist } from "../../src/core/performances";

const ACCESS_TOKEN = "BQD3kx-test-token";

const keepEveryTape = async () => true;
const portlandMatches = (): Match[] => ["Release", "Even Flow", "Alive"].map((t) => pearlJamOutcomes[t] as Match);
const prepare = (setlist: SetlistFmSetlist) => prepareSetlist(setlist, { keepTape: keepEveryTape });

interface Progress {
  n: number;
  total: number;
  performance: Performance;
}

function progressLog() {
  const reports: Progress[] = [];
  return { reports, onProgress: (p: Progress) => void reports.push({ ...p }) };
}

const progressText = (reports: Progress[]) => reports.map((p) => `${p.n}/${p.total} ${p.performance.title}`);

// ---------------------------------------------------------------- AC-15

describe("previewMatches — M1 (Pearl Jam, Portland)", () => {
  it("AC-15: one Match search per kept Performance, in played order, with the given token", async () => {
    const fake = makeFakeServices({ setlist: pearlJamPortland(), outcomes: pearlJamOutcomes });
    const prepared = await prepare(pearlJamPortland());
    const log = progressLog();
    await previewMatches(fake.services, prepared, ACCESS_TOKEN, { onProgress: log.onProgress });
    expect(fake.calls.findMatch.map((c) => [c.performance.title, c.accessToken])).toEqual([
      ["Release", ACCESS_TOKEN],
      ["Even Flow", ACCESS_TOKEN],
      ["Alive", ACCESS_TOKEN],
    ]);
    expect(fake.calls.findMatch.map((c) => c.performance)).toEqual(prepared.keptPerformances);
    expect(log.reports.map((r) => r.performance)).toEqual(prepared.keptPerformances);
  });

  it("AC-15: progress is reported before each search: (1 of 3, Release), (2 of 3, Even Flow), (3 of 3, Alive)", async () => {
    const events: string[] = [];
    const fake = makeFakeServices({ setlist: pearlJamPortland(), outcomes: pearlJamOutcomes }, events);
    const prepared = await prepare(pearlJamPortland());
    const log = progressLog();
    await previewMatches(fake.services, prepared, ACCESS_TOKEN, {
      onProgress: (p: Progress) => {
        events.push(`progress:${p.n}`);
        log.onProgress(p);
      },
    });
    expect(progressText(log.reports)).toEqual(["1/3 Release", "2/3 Even Flow", "3/3 Alive"]);
    expect(events).toEqual([
      "progress:1",
      "spotify:findMatch:Release",
      "progress:2",
      "spotify:findMatch:Even Flow",
      "progress:3",
      "spotify:findMatch:Alive",
    ]);
  });

  it("AC-15: the result has numbered rows with their Match, the Matches, no Misses and the playlist name", async () => {
    const fake = makeFakeServices({ setlist: pearlJamPortland(), outcomes: pearlJamOutcomes });
    const prepared = await prepare(pearlJamPortland());
    const preview = await previewMatches(fake.services, prepared, ACCESS_TOKEN, { onProgress: () => {} });
    expect(
      preview.rows.map((r: { number: number; performance: Performance; outcome: MatchOutcome }) => [
        r.number,
        r.performance.title,
        r.outcome,
      ]),
    ).toEqual([
      [1, "Release", pearlJamOutcomes.Release],
      [2, "Even Flow", pearlJamOutcomes["Even Flow"]],
      [3, "Alive", pearlJamOutcomes.Alive],
    ]);
    expect(preview.rows.map((r: { performance: Performance }) => r.performance)).toEqual(prepared.keptPerformances);
    expect(preview.matches.map((m: Match) => m.uri)).toEqual(PORTLAND_URIS);
    expect(preview.misses).toEqual([]);
    expect(preview.playlistName).toBe(PORTLAND_PLAYLIST_NAME);
  });

  it("AC-15: no creation: the only service calls are the 3 Match searches, in played order", async () => {
    const events: string[] = [];
    const fake = makeFakeServices({ setlist: pearlJamPortland(), outcomes: pearlJamOutcomes }, events);
    const prepared = await prepare(pearlJamPortland());
    const preview = await previewMatches(fake.services, prepared, ACCESS_TOKEN, { onProgress: () => {} });
    expect(events).toEqual(["spotify:findMatch:Release", "spotify:findMatch:Even Flow", "spotify:findMatch:Alive"]);
    expect(fake.calls.create).toEqual([]);
    expect(fake.calls.getSetlist).toEqual([]);
    expect(preview.matches.map((m: Match) => m.uri)).toEqual(PORTLAND_URIS);
  });

  it("AC-15: no creation: services whose create and update fail if called still give the full preview", async () => {
    const neverCalled = (name: string) => async () => {
      throw new Error(`the preview must not call ${name}`);
    };
    const fake = makeFakeServices({ setlist: pearlJamPortland(), outcomes: pearlJamOutcomes });
    const services = {
      findMatch: fake.services.findMatch,
      createSetlistPlaylist: neverCalled("createSetlistPlaylist"),
      updateSetlistPlaylist: neverCalled("updateSetlistPlaylist"),
      getSetlist: neverCalled("getSetlist"),
    } as unknown as RunServices;
    const prepared = await prepare(pearlJamPortland());
    const preview = await previewMatches(services, prepared, ACCESS_TOKEN, { onProgress: () => {} });
    expect(preview.playlistName).toBe(PORTLAND_PLAYLIST_NAME);
    expect(preview.matches.map((m: Match) => m.uri)).toEqual(PORTLAND_URIS);
    expect(fake.calls.findMatch.map((c) => c.performance.title)).toEqual(["Release", "Even Flow", "Alive"]);
  });

  it("AC-15: a services object with only the Match search is enough; each search gets the kept Performance itself and the token", async () => {
    const prepared = await prepare(pearlJamPortland());
    const searched: Array<{ performance: Performance; accessToken: string }> = [];
    const onlyMatchSearch: Pick<RunServices, "findMatch"> = {
      async findMatch(performance, accessToken) {
        searched.push({ performance, accessToken });
        return pearlJamOutcomes[performance.title] as Match;
      },
    };
    const preview = await previewMatches(onlyMatchSearch, prepared, ACCESS_TOKEN, {});
    expect(searched).toEqual(prepared.keptPerformances.map((performance) => ({ performance, accessToken: ACCESS_TOKEN })));
    expect(preview.matches).toEqual(portlandMatches());
    expect(preview.misses).toEqual([]);
    expect(preview.playlistName).toBe(PORTLAND_PLAYLIST_NAME);
  });

  it("AC-15: without onProgress the step still runs every search and gives the same result", async () => {
    const withProgress = makeFakeServices({ setlist: pearlJamPortland(), outcomes: pearlJamOutcomes });
    const withoutProgress = makeFakeServices({ setlist: pearlJamPortland(), outcomes: pearlJamOutcomes });
    const prepared = await prepare(pearlJamPortland());
    const expected = await previewMatches(withProgress.services, prepared, ACCESS_TOKEN, { onProgress: () => {} });
    const preview = await previewMatches(withoutProgress.services, prepared, ACCESS_TOKEN, {});
    expect(withoutProgress.calls.findMatch.map((c) => c.performance.title)).toEqual(["Release", "Even Flow", "Alive"]);
    expect(preview).toEqual(expected);
  });

  it("AC-15: Nirvana U1 → 9 rows, Spank Thru a Miss, 8 Matches in played order", async () => {
    const fake = makeFakeServices({ setlist: nirvanaTacoma(), outcomes: nirvanaOutcomes });
    const preview = await previewMatches(fake.services, await prepare(nirvanaTacoma()), ACCESS_TOKEN, {
      onProgress: () => {},
    });
    expect(preview.rows.map((r: { number: number; performance: Performance }) => [r.number, r.performance.title])).toEqual(
      NIRVANA_KEPT_TITLES.map((t, i) => [i + 1, t]),
    );
    expect(preview.rows[5]!.outcome.kind).toBe("miss");
    expect(preview.matches.map((m: Match) => m.uri)).toEqual(NIRVANA_URIS);
    expect(preview.misses.map((m: { title: string; artist: string }) => [m.title, m.artist])).toEqual([
      ["Spank Thru", "Nirvana"],
    ]);
    expect(preview.playlistName).toBe(NIRVANA_PLAYLIST_NAME);
  });

  it("AC-15: a song played twice is searched twice and its Match is listed twice", async () => {
    const brianstorm = match("2JUVKZaRwH8L3h5eKq7EvC", "Brianstorm", "Pearl Jam", "Some Album");
    const setlist = withSongs(pearlJamPortland(), [{ name: "Brianstorm" }, { name: "Brianstorm" }]);
    const fake = makeFakeServices({ setlist, outcomes: { Brianstorm: brianstorm } });
    const preview = await previewMatches(fake.services, await prepare(setlist), ACCESS_TOKEN, { onProgress: () => {} });
    expect(fake.calls.findMatch.map((c) => c.performance.title)).toEqual(["Brianstorm", "Brianstorm"]);
    expect(preview.rows.map((r) => [r.number, r.performance.title, r.performance.position, r.outcome])).toEqual([
      [1, "Brianstorm", 1, brianstorm],
      [2, "Brianstorm", 2, brianstorm],
    ]);
    expect(preview.matches).toEqual([brianstorm, brianstorm]);
    expect(preview.matches[0]!.uri).toBe("spotify:track:2JUVKZaRwH8L3h5eKq7EvC");
    expect(preview.misses).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-16

describe("previewMatches — nothing to search, or every search a Miss", () => {
  it("AC-16: no kept Performances → no search, no progress; no rows, Matches or Misses; the playlist name", async () => {
    const fake = makeFakeServices({ setlist: portlandOnlyUnknownSongs() });
    const log = progressLog();
    const preview = await previewMatches(fake.services, await prepare(portlandOnlyUnknownSongs()), ACCESS_TOKEN, {
      onProgress: log.onProgress,
    });
    expect(fake.calls.findMatch).toEqual([]);
    expect(log.reports).toEqual([]);
    expect(preview.rows).toEqual([]);
    expect(preview.matches).toEqual([]);
    expect(preview.misses).toEqual([]);
    expect(preview.playlistName).toBe(PORTLAND_PLAYLIST_NAME);
  });

  it("AC-16: every search a Miss → 3 rows, no Matches, 3 Misses in played order, no error", async () => {
    const allMiss: Record<string, MatchSpec> = { Release: "miss", "Even Flow": "miss", Alive: "miss" };
    const fake = makeFakeServices({ setlist: pearlJamPortland(), outcomes: allMiss });
    const preview = await previewMatches(fake.services, await prepare(pearlJamPortland()), ACCESS_TOKEN, {
      onProgress: () => {},
    });
    expect(preview.rows).toHaveLength(3);
    expect(preview.rows.map((r: { outcome: MatchOutcome }) => r.outcome.kind)).toEqual(["miss", "miss", "miss"]);
    expect(preview.matches).toEqual([]);
    expect(preview.misses.map((m: { title: string }) => m.title)).toEqual(["Release", "Even Flow", "Alive"]);
  });
});

// ---------------------------------------------------------------- AC-17

/** Match search whose answers the test releases by hand, one deferred per search. */
function controlledSearch() {
  const pending: Array<{ title: string; answer: Deferred<MatchOutcome> }> = [];
  const services = {
    findMatch(performance: Performance, _accessToken: string): Promise<MatchOutcome> {
      const answer = deferred<MatchOutcome>();
      pending.push({ title: performance.title, answer });
      return answer.promise;
    },
  };
  const typed: Pick<RunServices, "findMatch"> = services;
  return { services: typed, pending };
}

describe("previewMatches — cancellation", () => {
  it("AC-17: a signal aborted before the step starts → no search, no progress, the run-cancelled error", async () => {
    const fake = makeFakeServices({ setlist: pearlJamPortland(), outcomes: pearlJamOutcomes });
    const controller = new AbortController();
    controller.abort();
    const log = progressLog();
    const err = await captureError(
      previewMatches(fake.services, await prepare(pearlJamPortland()), ACCESS_TOKEN, {
        onProgress: log.onProgress,
        signal: controller.signal,
      }),
    );
    expect(err).toBeInstanceOf(RunCancelledError);
    expect(fake.calls.findMatch).toEqual([]);
    expect(log.reports).toEqual([]);
  });

  it("AC-17: an abort while search 2 (Even Flow) is in flight ends promptly; Alive is never searched; the late answer is ignored", async () => {
    const search = controlledSearch();
    const controller = new AbortController();
    const log = progressLog();
    const running = previewMatches(search.services, await prepare(pearlJamPortland()), ACCESS_TOKEN, {
      onProgress: log.onProgress,
      signal: controller.signal,
    });
    const outcome = captureError(running);

    await flush();
    expect(search.pending.map((p) => p.title)).toEqual(["Release"]);
    search.pending[0]!.answer.resolve(pearlJamOutcomes.Release as Match);
    await flush();
    expect(search.pending.map((p) => p.title)).toEqual(["Release", "Even Flow"]);

    controller.abort();
    const err = await within(outcome, 1000);
    expect(err).toBeInstanceOf(RunCancelledError);

    search.pending[1]!.answer.resolve(pearlJamOutcomes["Even Flow"] as Match);
    await flush();
    expect(search.pending.map((p) => p.title)).toEqual(["Release", "Even Flow"]);
    expect(progressText(log.reports)).toEqual(["1/3 Release", "2/3 Even Flow"]);
  });

  it("AC-17: an abort while search 1 (Release) is in flight ends promptly; only (1 of 3) was reported; nothing more is searched", async () => {
    const search = controlledSearch();
    const controller = new AbortController();
    const log = progressLog();
    const outcome = captureError(
      previewMatches(search.services, await prepare(pearlJamPortland()), ACCESS_TOKEN, {
        onProgress: log.onProgress,
        signal: controller.signal,
      }),
    );
    await flush();
    expect(search.pending.map((p) => p.title)).toEqual(["Release"]);

    controller.abort();
    expect(await within(outcome, 1000)).toBeInstanceOf(RunCancelledError);
    search.pending[0]!.answer.resolve(pearlJamOutcomes.Release as Match);
    await flush();
    expect(search.pending.map((p) => p.title)).toEqual(["Release"]);
    expect(progressText(log.reports)).toEqual(["1/3 Release"]);
  });

  it("AC-17: an abort right after search 1 answers, with no search in flight → no search 2 and no (2 of 3) report", async () => {
    const search = controlledSearch();
    const controller = new AbortController();
    const log = progressLog();
    const outcome = captureError(
      previewMatches(search.services, await prepare(pearlJamPortland()), ACCESS_TOKEN, {
        onProgress: log.onProgress,
        signal: controller.signal,
      }),
    );
    await flush();
    search.pending[0]!.answer.resolve(pearlJamOutcomes.Release as Match);
    controller.abort();

    expect(await within(outcome, 1000)).toBeInstanceOf(RunCancelledError);
    await flush();
    expect(search.pending.map((p) => p.title)).toEqual(["Release"]);
    expect(progressText(log.reports)).toEqual(["1/3 Release"]);
  });

  it("AC-17: an abort from the progress report of search 2, before it is sent → search 2 is never made", async () => {
    const search = controlledSearch();
    const controller = new AbortController();
    const reports: string[] = [];
    const outcome = captureError(
      previewMatches(search.services, await prepare(pearlJamPortland()), ACCESS_TOKEN, {
        onProgress: (p) => {
          reports.push(`${p.n}/${p.total} ${p.performance.title}`);
          if (p.n === 2) controller.abort();
        },
        signal: controller.signal,
      }),
    );
    await flush();
    search.pending[0]!.answer.resolve(pearlJamOutcomes.Release as Match);

    expect(await within(outcome, 1000)).toBeInstanceOf(RunCancelledError);
    await flush();
    expect(search.pending.map((p) => p.title)).toEqual(["Release"]);
    expect(reports).toEqual(["1/3 Release", "2/3 Even Flow"]);
  });

  it("AC-17: an abort right after the last search answers, before the step returns → the run-cancelled error, no result", async () => {
    const search = controlledSearch();
    const controller = new AbortController();
    const log = progressLog();
    const outcome = captureError(
      previewMatches(search.services, await prepare(pearlJamPortland()), ACCESS_TOKEN, {
        onProgress: log.onProgress,
        signal: controller.signal,
      }),
    );
    for (const title of ["Release", "Even Flow"]) {
      await flush();
      search.pending.at(-1)!.answer.resolve(pearlJamOutcomes[title] as Match);
    }
    await flush();
    expect(search.pending.map((p) => p.title)).toEqual(["Release", "Even Flow", "Alive"]);
    search.pending[2]!.answer.resolve(pearlJamOutcomes.Alive as Match);
    controller.abort();

    expect(await within(outcome, 1000)).toBeInstanceOf(RunCancelledError);
    expect(progressText(log.reports)).toEqual(["1/3 Release", "2/3 Even Flow", "3/3 Alive"]);
  });

  it("AC-17: the step leaves no abort listener on the signal: at most one while a search is in flight, none after it ends", async () => {
    const controller = new AbortController();
    const listenersDuringSearch: number[] = [];
    const services: Pick<RunServices, "findMatch"> = {
      async findMatch(performance) {
        listenersDuringSearch.push(getEventListeners(controller.signal, "abort").length);
        return pearlJamOutcomes[performance.title] as Match;
      },
    };
    const preview = await previewMatches(services, await prepare(pearlJamPortland()), ACCESS_TOKEN, {
      signal: controller.signal,
    });
    expect(preview.matches).toEqual(portlandMatches());
    expect(listenersDuringSearch).toEqual([1, 1, 1]);
    expect(getEventListeners(controller.signal, "abort")).toEqual([]);
  });

  it("AC-17: with no signal the step runs to the end", async () => {
    const fake = makeFakeServices({ setlist: pearlJamPortland(), outcomes: pearlJamOutcomes });
    const preview = await previewMatches(fake.services, await prepare(pearlJamPortland()), ACCESS_TOKEN, {
      onProgress: () => {},
    });
    expect(preview.matches).toHaveLength(3);
    expect(fake.calls.findMatch).toHaveLength(3);
  });
});
