// Shared values for the Artist suggestions route: its two catalogue rows (E-28, E-29), MusicBrainz's
// recorded "radiohed" answer (B1) and the Artist suggestions it gives, setlist.fm search payloads,
// and small helpers to count the core calls a test caused.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";
import { errorBodySchema } from "../../../../src/web/shared/index.js";
import { answer, type Answer, type Harness } from "./harness";

export const SUGGEST = "/api/artist-suggestions";
export const suggestPath = (name: string) => `${SUGGEST}?name=${encodeURIComponent(name)}`;

export const MB_CONTACT = "https://example.org/playset";
export const MB_OFF_LINE = "The MusicBrainz fallback is off: PLAYSET_MUSICBRAINZ_CONTACT is not set.";
export const MB_UNAVAILABLE_LINE = "MusicBrainz didn't answer; suggestions came from setlist.fm only.";

// ---------------------------------------------------------------- the two new catalogue rows

export const E28 = { error: { code: "INVALID_INPUT", message: "Type at least 2 letters to see suggestions." } };
export const E29 = {
  error: {
    code: "RATE_LIMITED",
    message: "Too many suggestions from here in the last hour.",
    hint: "Wait a little, or press Search.",
  },
};

interface Res {
  status: number;
  body: unknown;
  headers: Record<string, string | string[] | undefined>;
}

export function expectE28(res: Res) {
  expect(res.status).toBe(400);
  expect(String(res.headers["content-type"])).toMatch(/^application\/json/);
  expect(res.body).toStrictEqual(E28);
  expect(errorBodySchema.safeParse(res.body).success).toBe(true);
  expect(res.headers["retry-after"]).toBeUndefined();
}

export function expectE29(res: Res, retryAfter: number) {
  expect(res.status).toBe(429);
  expect(String(res.headers["content-type"])).toMatch(/^application\/json/);
  expect(res.body).toStrictEqual(E29);
  expect(errorBodySchema.safeParse(res.body).success).toBe(true);
  expect(res.headers["retry-after"]).toBe(String(retryAfter));
}

// ---------------------------------------------------------------- MusicBrainz (B1)

const here = dirname(fileURLToPath(import.meta.url));

/** MusicBrainz's recorded answer for "radiohed" (B1): four hits, the last under the score cut. */
export function radiohedMusicBrainzBody(): { artists: Array<Record<string, unknown>> } {
  return JSON.parse(readFileSync(join(here, "..", "..", "..", "musicbrainz", "fixtures", "search-radiohed.json"), "utf8"));
}

export const RADIOHEAD_MBID = "a74b1b7f-71a5-4011-9441-d0b5e4122711";

/** The Artist suggestions B1 gives, as the server sends them. */
export const RADIOHED_SUGGESTIONS = [
  { name: "Radiohead", mbid: RADIOHEAD_MBID, source: "musicbrainz" },
  { name: "Yannis RockRadioHermes", mbid: "3f1d2c4b-5a6e-4f70-8a9b-0c1d2e3f4a5b", source: "musicbrainz" },
  {
    name: "radiohead 3",
    mbid: "7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b",
    disambiguation: "Radiohead tribute band",
    source: "musicbrainz",
  },
];

export const radiohed: Answer = answer(200, radiohedMusicBrainzBody());
/** A MusicBrainz answer with only the Radiohead hit (score 100). */
export const onlyRadiohead: Answer = () => {
  const body = radiohedMusicBrainzBody();
  return answer(200, { ...body, count: 1, artists: body.artists.slice(0, 1) })();
};
export const musicBrainzBusy: Answer = answer(
  503,
  { error: "The MusicBrainz web server is currently busy. Please try again later." },
  { "retry-after": "1", "x-ratelimit-zone": "global" },
);
export const musicBrainzServerError: Answer = answer(500, { error: "Internal Server Error" });
export const musicBrainzNoHits: Answer = answer(200, { created: "2026-11-28T10:12:44.000Z", count: 0, offset: 0, artists: [] });

// ---------------------------------------------------------------- setlist.fm search payloads

/** A one-page setlist.fm Artist search with the given Artists. */
export function setlistFmSearch(artists: Array<{ name: string; mbid: string; disambiguation?: string }>) {
  return {
    type: "artists",
    itemsPerPage: 30,
    page: 1,
    total: artists.length,
    artist: artists.map((a) => ({
      mbid: a.mbid,
      name: a.name,
      sortName: a.name,
      ...(a.disambiguation === undefined ? {} : { disambiguation: a.disambiguation }),
      url: `https://www.setlist.fm/setlists/${a.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-1bd6a9f4.html`,
    })),
  };
}

export const setlistFmNoArtists = () => ({ type: "artists", itemsPerPage: 30, page: 1, total: 0, artist: [] });

export const GENESIS_OWUSU = { name: "Genesis Owusu", mbid: "4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d" };
export const MUSE = { name: "Muse", mbid: "9c9f1380-2516-4fc9-a3e6-f9f61941d090" };

// ---------------------------------------------------------------- counting

/** The `artistName` of every setlist.fm Artist search sent so far (one per core call). */
export const setlistFmSearches = (h: Harness) =>
  h.setlistFmRequests()
    .filter((r) => r.url.pathname === "/rest/1.0/search/artists")
    .map((r) => r.url.searchParams.get("artistName"));

/**
 * Strings no suggestions answer (body or header) may hold, on top of the harness's NEVER_SENT. The step's
 * `score` and `fallback` are checked as JSON keys, so a hint that merely uses the word still passes.
 */
export const SUGGESTIONS_NEVER_SENT = ["example.org/playset", '"score":', "MusicBrainz web server", '"fallback":', '"autoPick":'];
