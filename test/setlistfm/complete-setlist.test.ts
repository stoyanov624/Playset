// PRD 0011 — the setlist.fm side of Incomplete Setlists: the Setlist note reaches the incomplete
// check unchanged (AC-6). Every request is answered by a scripted fake fetch (no network).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { toPerformances, type PerformancesResult, type SetlistFmSetlist } from "../../src/core/performances";
import { loadFixture, makeClient, makeFakes, ok } from "./helpers";

const PEARL_JAM_MBID = "83b9cbe7-9857-49e2-ab8e-b57b01038103";

const sharedFixtures = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "performances");
const loadShared = (file: string) => JSON.parse(readFileSync(join(sharedFixtures, file), "utf8")) as SetlistFmSetlist;

const status = (r: PerformancesResult) => (r as unknown as { incompleteStatus: unknown }).incompleteStatus;

let counter = 0;
function pjSetlist(sets: unknown, extra: Record<string, unknown> = {}): SetlistFmSetlist {
  counter++;
  const id = `9${String(counter).padStart(7, "0")}`;
  return {
    id,
    eventDate: "01-11-2026",
    artist: { mbid: PEARL_JAM_MBID, name: "Pearl Jam" },
    venue: {
      id: "7bd6e1a0",
      name: "Some Arena",
      city: { id: "5419384", name: "Denver", country: { code: "US", name: "United States" } },
    },
    url: `https://www.setlist.fm/setlist/pearl-jam/2026/some-arena-denver-co-${id}.html`,
    sets,
    ...extra,
  } as unknown as SetlistFmSetlist;
}
const complete = (extra: Record<string, unknown> = {}) =>
  pjSetlist({ set: [{ song: [{ name: "Release" }, { name: "Alive" }] }] }, extra);

// ---------------------------------------------------------------- AC-6

describe("the Setlist note reaches the incomplete check", () => {
  it("AC-6: a Setlist fetched by id keeps its Setlist note unchanged, and it makes the Setlist incomplete", async () => {
    const radiohead = loadShared("radiohead-2bf3d4e6-note-incomplete.json");
    const fakes = makeFakes([ok(radiohead)]);
    const setlist = await makeClient(fakes).getSetlist("2bf3d4e6");

    expect(setlist).toEqual(loadShared("radiohead-2bf3d4e6-note-incomplete.json"));
    expect((setlist as unknown as { info?: string }).info).toBe("Setlist incomplete");
    expect(status(toPerformances(setlist))).toEqual({
      isIncomplete: true,
      unknownSongCount: 0,
      matchedPhrase: "incomplete",
      setlistNote: "Setlist incomplete",
    });
  });

  it("AC-6: a Setlist found in a page of the Artist's setlists keeps its Setlist note (Seattle, 'cut short')", () => {
    const seattle = loadFixture("setlists-pearl-jam-p1.json").setlist[2] as SetlistFmSetlist;

    expect(status(toPerformances(seattle))).toEqual({
      isIncomplete: true,
      unknownSongCount: 0,
      matchedPhrase: "cut short",
      setlistNote: "Show cut short after a power outage.",
    });
  });

  it("AC-6: a Setlist without a Setlist note is handled like one with an empty note", () => {
    const noNote = complete();
    const emptyNote = complete({ info: "" });

    expect(status(toPerformances(noNote))).toEqual({ isIncomplete: false, unknownSongCount: 0 });
    expect(status(toPerformances(emptyNote))).toEqual({ isIncomplete: false, unknownSongCount: 0 });
  });
});
