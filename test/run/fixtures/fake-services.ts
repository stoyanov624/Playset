// Fakes for the steps of the run: fake setlist.fm (one Setlist) and fake Spotify (Match search,
// creation). Nothing here touches the network. Every call is appended to one shared `events` log
// so tests can check the order of progress reports and service calls.
import type { Match, MatchOutcome, Miss, Performance, SetlistFmSetlist, Show } from "../../../src/core/index.js";
import type { RunServices } from "../../../src/core/run/index.js";
import { fixtureA } from "./setlists";

export const TOKEN = "BQD-test-token";

export const CREATED_PLAYLIST_ID = "7GhIjKlMnOpQrStUvWxYzA";
export const CREATED_SHARE_URL = "https://open.spotify.com/playlist/7GhIjKlMnOpQrStUvWxYzA";

// ---------------------------------------------------------------- Matches (PRD 0003 shape)

export function match(id: string, name: string, artists: string | string[], album: string, live = false): Match {
  return {
    kind: "match",
    uri: `spotify:track:${id}`,
    id,
    name,
    artists: Array.isArray(artists) ? artists : [artists],
    album,
    live,
  } as Match;
}

export type MatchSpec = Match | "miss";

/** Fixture R — Spotify search outcomes for Fixture A, by Performance title. */
export const fixtureR: Record<string, MatchSpec> = {
  "I Want It All": match("1d6ZfnbHbkHb1Gcz6Dcfbl", "I Want It All - Remastered 2011", "Queen", "The Miracle (2011 Remaster)"),
  "Sculptures of Anything Goes": match("4LRPiXqCikLlN15c3yImP7", "Sculptures Of Anything Goes", "Arctic Monkeys", "The Car"),
  Brianstorm: match("2PYNLpcbVSE1hzFg4Ofmd9", "Brianstorm", "Arctic Monkeys", "Favourite Worst Nightmare"),
  "Don't Sit Down 'Cause I've Moved Your Chair": match(
    "6Lq8ZB8b9zJ3oDTTpSPRfV",
    "Don't Sit Down 'Cause I've Moved Your Chair",
    "Arctic Monkeys",
    "Suck It and See",
  ),
  "505": match("2x8evxqUlF0eRabbW2JBJd", "505", "Arctic Monkeys", "Favourite Worst Nightmare"),
  "Mardy Bum": match(
    "0kqA4Fm1Jj6GdW4Ws9bNXa",
    "Mardy Bum",
    "Arctic Monkeys",
    "Whatever People Say I Am, That's What I'm Not",
  ),
  // PRD 0008 P2 — Fixture R extended with the parts of Fixture A's medleys
  "Teddy Picker": match("0BxE4FqsDD1Ot4YuBXwAPp", "Teddy Picker", "Arctic Monkeys", "Favourite Worst Nightmare"),
  "Crying Lightning": match("4nDOavRzjNNwUcCkhnLkBX", "Crying Lightning", "Arctic Monkeys", "Humbug"),
  Cornerstone: match("5bdQGzFFHSKZtIkwfP8BaN", "Cornerstone", "Arctic Monkeys", "Humbug"),
  "I Wanna Be Yours": match("5FVd6KXrgO9B3JPmC8OPst", "I Wanna Be Yours", "Arctic Monkeys", "AM"),
  "Baby, I'm Yours": "miss",
  "R U Mine?": match("2Hp4ZMWJ4D3ACvhzF6S0fM", "R U Mine?", "Arctic Monkeys", "AM"),
  "Mr. Blue Sky": match("2RlgNHKcydI9sayD2Df2xp", "Mr. Blue Sky", "Electric Light Orchestra", "Out of the Blue"),
  // E9
  "Untitled New Song": "miss",
  "Another New Song": "miss",
  // E7
  "Crown of Thorns": match("1aB2cD3eF4gH5iJ6kL7mN8", "Crown of Thorns", "Pearl Jam", "Live on Two Legs", true),
  "Déjà Vu": match("6sVQNUvcVFTXvlk3ec0ngd", "Déjà Vu (feat. Jay-Z)", ["Beyoncé", "JAY-Z"], "B'Day Deluxe Edition"),
};

/**
 * PRD 0010 "P1 revisited" — Spotify search outcomes for Fixture M (Pearl Jam medleys), by
 * Performance title. Only " / " splits, so "Even Flow + Alive" and "Porch + Yellow Ledbetter"
 * are single Performances, and both are Misses; every other title has PRD 0008 P1's Match.
 */
export const fixtureMOutcomes: Record<string, MatchSpec> = {
  "Interstellar Overdrive": match("1o4Bkk7FAfpVCGzk6V6Pqd", "Interstellar Overdrive", "Pink Floyd", "The Piper at the Gates of Dawn"),
  Release: match("4xGvbS8NnKtwKw5CXGkmA9", "Release", "Pearl Jam", "Ten"),
  Daughter: match("6rSFzV1CKBFnZ1EaPvcGSh", "Daughter", "Pearl Jam", "Vs."),
  "W.M.A.": match("0nO8qkPBSuhoN9IzxXK3Gq", "W.M.A.", "Pearl Jam", "Vs."),
  "Even Flow + Alive": "miss",
  Black: match("5Xak5fmy089t0FYmh3VJiY", "Black", "Pearl Jam", "Ten"),
  Jeremy: match("2ChmZaZVGhCSzzCV8Q1g8X", "Jeremy", "Pearl Jam", "Ten"),
  "Love/Hate": "miss",
  "Baba O'Riley": match("3qiyyUfYe7CRYLucrPmulD", "Baba O'Riley", "The Who", "Who's Next"),
  "Won't Get Fooled Again": match("2c8Rv4kUW6SLZqVHG4Kc4d", "Won't Get Fooled Again", "The Who", "Who's Next"),
  "Porch + Yellow Ledbetter": "miss",
};

/** The 9 Match URIs of P1 revisited (kept #1–#4, #6, #7, #9, #10, #11), in played order. */
export const P1_URIS = [
  "spotify:track:1o4Bkk7FAfpVCGzk6V6Pqd",
  "spotify:track:4xGvbS8NnKtwKw5CXGkmA9",
  "spotify:track:6rSFzV1CKBFnZ1EaPvcGSh",
  "spotify:track:0nO8qkPBSuhoN9IzxXK3Gq",
  "spotify:track:5Xak5fmy089t0FYmh3VJiY",
  "spotify:track:2ChmZaZVGhCSzzCV8Q1g8X",
  "spotify:track:3qiyyUfYe7CRYLucrPmulD",
  "spotify:track:2c8Rv4kUW6SLZqVHG4Kc4d",
  "spotify:track:5Xak5fmy089t0FYmh3VJiY",
];

/** E13 — "Baby, I'm Yours" matched through Barbara Lewis instead of a Miss. */
export const fixtureRWithoutMisses: Record<string, MatchSpec> = {
  ...fixtureR,
  "Baby, I'm Yours": match("3Ck5mGvUo8rQ8dYQcL9w1R", "Baby, I'm Yours", "Barbara Lewis", "Baby, I'm Yours"),
};

/** The 12 Match URIs of T1 (PRD 0008 P2), in played order. */
export const T1_URIS = [
  "spotify:track:1d6ZfnbHbkHb1Gcz6Dcfbl",
  "spotify:track:4LRPiXqCikLlN15c3yImP7",
  "spotify:track:2PYNLpcbVSE1hzFg4Ofmd9",
  "spotify:track:6Lq8ZB8b9zJ3oDTTpSPRfV",
  "spotify:track:2x8evxqUlF0eRabbW2JBJd",
  "spotify:track:0kqA4Fm1Jj6GdW4Ws9bNXa",
  "spotify:track:0BxE4FqsDD1Ot4YuBXwAPp",
  "spotify:track:4nDOavRzjNNwUcCkhnLkBX",
  "spotify:track:5bdQGzFFHSKZtIkwfP8BaN",
  "spotify:track:5FVd6KXrgO9B3JPmC8OPst",
  "spotify:track:2x8evxqUlF0eRabbW2JBJd",
  "spotify:track:2Hp4ZMWJ4D3ACvhzF6S0fM",
];

function missFor(performance: Performance): Miss {
  const miss: Record<string, unknown> = {
    kind: "miss",
    title: performance.title,
    artist: performance.artist,
    queries: [],
  };
  if (performance.originalArtist !== undefined) miss.originalArtist = performance.originalArtist;
  return miss as unknown as Miss;
}

/** A unique stand-in Match for a title not in the table (e.g. "Song 17", "Intro"). */
function generatedMatch(performance: Performance): Match {
  const id = `T${String(performance.position).padStart(21, "0")}`;
  return match(id, performance.title, performance.artist, "Some Album");
}

// ---------------------------------------------------------------- fake services

export type ServiceName = "getSetlist" | "createSetlistPlaylist";

export interface FakeServicesOptions {
  /** The Setlist returned by setlist.fm. Default: Fixture A. */
  setlist?: SetlistFmSetlist;
  /** Match outcomes by Performance title. Unknown titles get a generated Match. Default: Fixture R. */
  outcomes?: Record<string, MatchSpec>;
  /** Errors thrown by the Match search for the given titles. */
  failMatchOn?: Record<string, unknown>;
  /** Errors thrown by a service. */
  fail?: Partial<Record<ServiceName, unknown>>;
}

export interface RecordedCreate {
  show: Show;
  matches: Match[];
  options: { accessToken: string; public: boolean };
}

export function makeFakeServices(opts: FakeServicesOptions = {}, events: string[] = []) {
  const setlist = opts.setlist ?? fixtureA();
  const outcomes = opts.outcomes ?? fixtureR;
  const calls = {
    getSetlist: [] as string[],
    findMatch: [] as { performance: Performance; accessToken: string }[],
    create: [] as RecordedCreate[],
  };
  const stats = { inFlightMatches: 0, maxInFlightMatches: 0 };

  const failIfAsked = (name: ServiceName) => {
    const failure = opts.fail?.[name];
    if (failure !== undefined) throw failure;
  };

  const services = {
    async getSetlist(setlistId: string): Promise<SetlistFmSetlist> {
      events.push(`setlistfm:getSetlist:${setlistId}`);
      calls.getSetlist.push(setlistId);
      failIfAsked("getSetlist");
      return structuredClone(setlist);
    },

    async findMatch(performance: Performance, accessToken: string): Promise<MatchOutcome> {
      events.push(`spotify:findMatch:${performance.title}`);
      calls.findMatch.push({ performance: { ...performance }, accessToken });
      stats.inFlightMatches++;
      stats.maxInFlightMatches = Math.max(stats.maxInFlightMatches, stats.inFlightMatches);
      try {
        for (let i = 0; i < 3; i++) await Promise.resolve();
        const failure = opts.failMatchOn?.[performance.title];
        if (failure !== undefined) throw failure;
        const spec = outcomes[performance.title];
        if (spec === "miss") return missFor(performance);
        return spec ?? generatedMatch(performance);
      } finally {
        stats.inFlightMatches--;
      }
    },

    async createSetlistPlaylist(show: Show, matches: Match[], options: { accessToken: string; public: boolean }) {
      events.push("spotify:createSetlistPlaylist");
      calls.create.push({ show: { ...show }, matches: [...matches], options: { ...options } });
      failIfAsked("createSetlistPlaylist");
      return {
        id: CREATED_PLAYLIST_ID,
        shareUrl: CREATED_SHARE_URL,
        name: `${show.artist} – ${show.date} – ${show.city}`,
        trackCount: matches.length,
      };
    },
  };

  return { services: services as unknown as RunServices, calls, stats, events };
}

/** An error a keep-Tape decision passes on when its asker goes away (a closed question). */
export class ExitPromptError extends Error {
  override name = "ExitPromptError";
  constructor(message = "User force closed the prompt with SIGINT") {
    super(message);
  }
}
