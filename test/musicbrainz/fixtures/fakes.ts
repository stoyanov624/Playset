// Fakes for the MusicBrainz Artist search and the Artist steps (no network).
// - A fake clock whose `sleep` moves it (the default), or one tied to Vitest's fake timers
//   (`clock: "timers"`) so the 3-second MusicBrainz timeout and the waits share one timeline.
// - A fake fetch that routes by host: setlist.fm and MusicBrainz each answer from their own script
//   (setlist.fm answers 404 "not found" when its script is empty), and every request is recorded
//   with the clock time it started and the AbortSignal it was given.
// Response shapes follow setlist.fm REST 1.0 and the MusicBrainz web service 2 (JSON).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMemorySettingsStore, createRunServices } from "../../../src/core/index.js";

export const T0 = 1795716000000;
export const SETLISTFM_API_KEY = "sfm-test-key-0f3c9a";
export const MB_CONTACT = "https://example.org/playset";
export const MB_APP_VERSION = "0.1.0";
export const MB_CONFIG = { contact: MB_CONTACT, appVersion: MB_APP_VERSION } as const;
export const MB_SEARCH_URL = "https://musicbrainz.org/ws/2/artist";

export const RADIOHEAD_MBID = "a74b1b7f-71a5-4011-9441-d0b5e4122711";
export const ROCKRADIOHERMES_MBID = "3f1d2c4b-5a6e-4f70-8a9b-0c1d2e3f4a5b";
export const RADIOHEAD_3_MBID = "7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b";
export const MB_ARCTIC_MONKEYS_MBID = "ada7a83c-e3e1-40f1-93f9-3e73dbc9298a";
export const ANTARCTIC_MONKEYS_MBID = "1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a50";
export const SUBARCTIC_MONKEYS_MBID = "2c3d4e5f-6071-4829-9b0c-1d2e3f4a5b61";
export const ARCTIC_MONKEYZ_MBID = "3d4e5f60-7182-4930-8c1d-2e3f4a5b6c72";
export const ACDC_MBID = "66c662b6-6e2f-4930-8610-912e24c63ed1";
export const ACDC_UK_MBID = "5f607182-93a4-4b52-8e3f-4a5b6c7d8e94";

/** The Artists MusicBrainz's `radiohed~` hits give (B1): score 64 left out, no noise fields. */
export const RADIOHED_ARTISTS = [
  { name: "Radiohead", mbid: RADIOHEAD_MBID },
  { name: "Yannis RockRadioHermes", mbid: ROCKRADIOHERMES_MBID },
  { name: "radiohead 3", mbid: RADIOHEAD_3_MBID, disambiguation: "Radiohead tribute band" },
];

export const ARCTIC_MONKY_ARTISTS = [
  { name: "Arctic Monkeys", mbid: MB_ARCTIC_MONKEYS_MBID },
  { name: "Antarctic Monkeys", mbid: ANTARCTIC_MONKEYS_MBID, disambiguation: "Japanese garage band" },
  { name: "Subarctic Monkeys", mbid: SUBARCTIC_MONKEYS_MBID },
  { name: "Arctic Monkeyz", mbid: ARCTIC_MONKEYZ_MBID },
];

export const ACDC_ARTISTS = [
  { name: "AC/DC", mbid: ACDC_MBID },
  { name: "AC/DC UK", mbid: ACDC_UK_MBID, disambiguation: "UK AC/DC tribute band" },
];

// ---------------------------------------------------------------- fixtures

const here = dirname(fileURLToPath(import.meta.url));

/** Fresh copy of a recorded MusicBrainz body under test/musicbrainz/fixtures/. */
export function loadMusicBrainz<T = unknown>(file: string): T {
  return JSON.parse(readFileSync(join(here, file), "utf8")) as T;
}

/** Fresh copy of a setlist.fm fixture under test/setlistfm/fixtures/. */
export function loadSetlistFm<T = unknown>(file: string): T {
  return JSON.parse(readFileSync(join(here, "..", "..", "setlistfm", "fixtures", file), "utf8")) as T;
}

/** A MusicBrainz artist search body with the given hits. */
export function mbBody(artists: unknown[]) {
  return { created: "2026-11-28T10:12:44.000Z", count: artists.length, offset: 0, artists };
}

/** A one-page setlist.fm Artist search body. */
export function setlistFmSearch(artists: Array<{ name: string; mbid: string; disambiguation?: string }>) {
  return {
    type: "artists",
    itemsPerPage: 30,
    page: 1,
    total: artists.length,
    artist: artists.map((a, i) => ({
      mbid: a.mbid,
      name: a.name,
      sortName: a.name,
      disambiguation: a.disambiguation ?? "",
      url: `https://www.setlist.fm/setlists/artist-${i}.html`,
    })),
  };
}

// ---------------------------------------------------------------- responses

export interface RecordedRequest {
  url: string;
  parsed: URL;
  method: string;
  headers: Headers;
  signal: AbortSignal | undefined;
  /** Clock time at which the request started. */
  at: number;
}

export type Answer = (request: RecordedRequest) => Response | Promise<Response>;

export const json =
  (status: number, body: unknown, headers: Record<string, string> = {}): Answer =>
  () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", ...headers },
    });

export const ok = (body: unknown): Answer => json(200, body);

export const setlistFmNotFound: Answer = json(404, {
  code: 404,
  status: "Not Found",
  message: "not found",
  timestamp: "2026-11-28T10:12:44.000+0000",
});

export const setlistFmEmpty: Answer = ok({ type: "artists", itemsPerPage: 30, page: 1, total: 0, artist: [] });

export function mbBusy(retryAfter: string | null = "1"): Answer {
  return json(
    503,
    { error: "The MusicBrainz web server is currently busy. Please try again later." },
    retryAfter === null
      ? { "x-ratelimit-zone": "global" }
      : { "retry-after": retryAfter, "x-ratelimit-zone": "global" },
  );
}

export const networkFailure: Answer = () =>
  Promise.reject(
    Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
    }),
  );

/** Never answers on its own; rejects like fetch does when the request's signal aborts. */
export const hangUntilAborted: Answer = (request) =>
  new Promise<Response>((_, reject) => {
    const signal = request.signal;
    const fail = () => reject(signal?.reason ?? new DOMException("This operation was aborted", "AbortError"));
    if (signal?.aborted) fail();
    else signal?.addEventListener("abort", fail, { once: true });
  });

/** An answer the test releases later with `release(response)` (a late answer); it ignores the request's signal. */
export function deferred() {
  let resolve!: (res: Response) => void;
  const promise = new Promise<Response>((r) => {
    resolve = r;
  });
  const answer: Answer = () => promise;
  return { answer, release: (response: Response) => resolve(response) };
}

/** The setlist.fm "has none" answer as a Response (for `deferred().release`). */
export const setlistFmNotFoundResponse = () =>
  new Response(JSON.stringify({ code: 404, status: "Not Found", message: "not found" }), {
    status: 404,
    headers: { "Content-Type": "application/json" },
  });

/** A MusicBrainz 200 answer as a Response (for `deferred().release`). */
export const mbOkResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

// ---------------------------------------------------------------- fakes

export interface FakesOptions {
  setlistfm?: Answer[];
  musicbrainz?: Answer[];
  /** "manual" (default): `sleep` moves the clock at once. "timers": sleep and now run on Vitest's fake timers. */
  clock?: "manual" | "timers";
}

export function makeFakes(opts: FakesOptions = {}) {
  const setlistfmQueue = [...(opts.setlistfm ?? [])];
  const musicbrainzQueue = [...(opts.musicbrainz ?? [])];
  const timers = opts.clock === "timers";
  let time = T0;
  const sleeps: number[] = [];
  const requests: RecordedRequest[] = [];

  const now = () => (timers ? Date.now() : time);
  const sleep = (ms: number): Promise<void> => {
    sleeps.push(ms);
    if (timers) return new Promise((resolve) => setTimeout(resolve, ms));
    time += Math.max(0, ms);
    return Promise.resolve();
  };

  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(url);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const request: RecordedRequest = { url, parsed, method, headers, signal: signal ?? undefined, at: now() };
    requests.push(request);
    if (parsed.hostname === "api.setlist.fm") {
      const next = setlistfmQueue.shift() ?? setlistFmNotFound;
      return next(request);
    }
    if (parsed.hostname === "musicbrainz.org") {
      const next = musicbrainzQueue.shift();
      if (!next) throw new Error(`fake fetch: unexpected MusicBrainz request #${mbRequests().length} to ${url}`);
      return next(request);
    }
    throw new Error(`fake fetch: unexpected request to ${url}`);
  };

  const mbRequests = () => requests.filter((r) => r.parsed.hostname === "musicbrainz.org");
  const setlistFmRequests = () => requests.filter((r) => r.parsed.hostname === "api.setlist.fm");
  const enqueueMusicBrainz = (...more: Answer[]) => musicbrainzQueue.push(...more);
  const enqueueSetlistFm = (...more: Answer[]) => setlistfmQueue.push(...more);

  return { fetch, sleep, now, sleeps, requests, mbRequests, setlistFmRequests, enqueueMusicBrainz, enqueueSetlistFm };
}

export type Fakes = ReturnType<typeof makeFakes>;

/** The real services over the fakes; MusicBrainz configured unless `musicBrainz: null`. */
export function buildServices(
  fakes: Fakes,
  opts: { musicBrainz?: { contact: string; appVersion: string } | null; apiKey?: string | null } = {},
) {
  const apiKey = opts.apiKey === undefined ? SETLISTFM_API_KEY : opts.apiKey;
  const settings = createMemorySettingsStore(apiKey === null ? undefined : { settings: { setlistfmApiKey: apiKey } });
  const musicBrainz = opts.musicBrainz === undefined ? MB_CONFIG : opts.musicBrainz;
  const base = { fetch: fakes.fetch, sleep: fakes.sleep, now: fakes.now, settings };
  return musicBrainz === null ? createRunServices(base) : createRunServices({ ...base, musicBrainz });
}

// ---------------------------------------------------------------- helpers

/** The services' MusicBrainz Artist search member, failing the test when the services have none. */
export function musicBrainzSearch(services: ReturnType<typeof buildServices>) {
  const search = services.searchMusicBrainzArtists;
  if (typeof search !== "function") throw new Error("the services have no MusicBrainz Artist search");
  return search;
}

export async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("Expected the promise to reject, but it resolved");
}

/** Everything a front-end might show for an error, its causes included. */
export function errorText(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  for (let i = 0; i < 10 && current !== undefined && current !== null; i++) {
    parts.push(String(current));
    if (typeof current === "object") {
      const { message, hint } = current as { message?: unknown; hint?: unknown };
      if (typeof message === "string") parts.push(message);
      if (typeof hint === "string") parts.push(hint);
    }
    current = (current as { cause?: unknown }).cause;
  }
  return parts.join("\n");
}

/** The decoded `query` value of a MusicBrainz request. */
export const decodedQuery = (request: RecordedRequest) => request.parsed.searchParams.get("query");

/**
 * Whether the promise has settled once pending work has had its chance: a few real `setImmediate` turns,
 * which Vitest's fake timers here (setTimeout, clearTimeout, Date only) leave untouched, so every microtask
 * and already-due callback has run, but no faked timer moves.
 */
export async function settle(promise: Promise<unknown>): Promise<{ settled: boolean }> {
  let settled = false;
  promise.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve));
  return { settled };
}
