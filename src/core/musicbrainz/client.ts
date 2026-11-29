// The MusicBrainz Artist search, asked only when setlist.fm finds no Artist for a typed name. Its terms are
// fuzzy (`radiohed~` finds Radiohead), and a MusicBrainz id is the same Artist id setlist.fm uses.
// MusicBrainz limits each source address to about one request per second and answers 503 when busy, so one
// client spaces its requests, never retries, and lets a busy answer hold back the next request.
import { HttpError, createRequester, type FetchLike, type RequestPolicy, type Sleep } from "../http/index.js";
import { MusicBrainzSearchError } from "./errors.js";

const SEARCH_URL = "https://musicbrainz.org/ws/2/artist";
/** At most this many hits are asked for; the Visitor is shown no more. */
const SEARCH_LIMIT = 8;
/** Hits scoring lower are noise (MusicBrainz scores its best hit 100, near misses 70-85). */
const MIN_SCORE = 70;
/** Tokens this long or longer are searched fuzzily; shorter ones would match too much. */
const MIN_FUZZY_TOKEN_LENGTH = 4;
/** Upper-case words MusicBrainz reads as operators; an Artist name like "Hall AND Oates" means the word. */
const OPERATOR_WORDS = new Set(["AND", "OR", "NOT"]);
/** A search, its wait for a turn included, gives up after this long: the Visitor is still typing. */
const SEARCH_TIMEOUT_MS = 3000;

/** How Playset talks to MusicBrainz: spaced above its one-per-second limit, 503 as busy, no retry. */
export const musicBrainzRequestPolicy: RequestPolicy = {
  name: "MusicBrainz",
  maxAttempts: 1,
  minIntervalMs: 1100,
  busyStatuses: [503],
  allowedUrlPrefixes: ["https://musicbrainz.org/ws/2/"],
};

/** Who runs this Playset, sent in the User-Agent as MusicBrainz asks. */
export interface MusicBrainzConfig {
  /** A URL or email address where the operator can be reached. */
  contact: string;
  appVersion: string;
}

export interface MusicBrainzClientDeps {
  fetch: FetchLike;
  sleep: Sleep;
  now: () => number;
}

/** An Artist MusicBrainz found; its `mbid` is also the setlist.fm Artist id. */
export interface MusicBrainzArtist {
  name: string;
  mbid: string;
  /** MusicBrainz's short description; absent when none is given. */
  disambiguation?: string;
}

export interface SearchMusicBrainzArtistsOptions {
  /** Ends the search at once; no request is sent after the abort. */
  signal?: AbortSignal | undefined;
}

export interface MusicBrainzClient {
  /** The close matches for a typed name, in MusicBrainz's order; fails on any trouble, never retries. */
  searchArtists(name: string, options?: SearchMusicBrainzArtistsOptions): Promise<MusicBrainzArtist[]>;
}

export function createMusicBrainzClient(config: MusicBrainzConfig, deps: MusicBrainzClientDeps): MusicBrainzClient {
  const request = createRequester(
    // The contact is not a secret, but it is the operator's, so no failure text repeats it.
    { ...musicBrainzRequestPolicy, secrets: () => [config.contact] },
    { fetch: deps.fetch, sleep: deps.sleep, now: deps.now },
  );
  const headers = { "User-Agent": `Playset/${config.appVersion} ( ${config.contact} )`, Accept: "application/json" };

  async function search(name: string, signal: AbortSignal): Promise<MusicBrainzArtist[]> {
    const url = `${SEARCH_URL}?query=${encodeQueryPart(fuzzyQuery(name))}&fmt=json&limit=${SEARCH_LIMIT}`;
    let response: Response;
    try {
      response = await request(url, { method: "GET", headers, signal });
    } catch (err) {
      if (err instanceof HttpError) throw new MusicBrainzSearchError(err.message, { cause: err });
      throw err;
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new MusicBrainzSearchError("MusicBrainz answered with something that is not JSON.");
    }
    return readHits(body);
  }

  return {
    async searchArtists(name, { signal } = {}) {
      return withDeadline(signal, SEARCH_TIMEOUT_MS, (deadline) => untilAborted(deadline, search(name, deadline)));
    },
  };
}

/**
 * Runs the work with a signal that aborts when the caller's signal does or when `ms` have passed, each
 * with its own MusicBrainzSearchError as the reason. A caller that has already aborted gets no work run.
 */
async function withDeadline<T>(
  signal: AbortSignal | undefined,
  ms: number,
  work: (deadline: AbortSignal) => Promise<T>,
): Promise<T> {
  const cancelled = () => new MusicBrainzSearchError("The MusicBrainz search was cancelled.");
  if (signal?.aborted) throw cancelled();
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new MusicBrainzSearchError("MusicBrainz did not answer in time.")),
    ms,
  );
  const onCancel = () => controller.abort(cancelled());
  signal?.addEventListener("abort", onCancel, { once: true });
  try {
    return await work(controller.signal);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCancel);
  }
}

/**
 * The typed name as a fuzzy Lucene query: whitespace collapsed, every Lucene special character escaped, and
 * `~` on each token of 4 or more characters (counted before escaping); the operator words AND, OR and NOT
 * are sent lower case so they are searched as words.
 */
function fuzzyQuery(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((token) => (OPERATOR_WORDS.has(token) ? token.toLowerCase() : token))
    .map((token) => {
      const escaped = token.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, "\\$&");
      return [...token].length >= MIN_FUZZY_TOKEN_LENGTH ? `${escaped}~` : escaped;
    })
    .join(" ");
}

// A typed name can hold a broken character (a lone surrogate); it is sent as U+FFFD, as URLSearchParams
// would, instead of crashing the query building.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Percent-encoded so that a space is %20 and a `+` is %2B, never a raw `+` MusicBrainz would read as a space. */
function encodeQueryPart(part: string): string {
  return encodeURIComponent(part.replace(LONE_SURROGATE, "�"));
}

/** The hits worth suggesting; an odd hit is skipped, but an answer without a readable hit list is a failure. */
function readHits(body: unknown): MusicBrainzArtist[] {
  if (typeof body !== "object" || body === null) {
    throw new MusicBrainzSearchError("MusicBrainz answered without a list of Artists.");
  }
  const { artists } = body as { artists?: unknown };
  if (artists === undefined) return [];
  if (!Array.isArray(artists)) throw new MusicBrainzSearchError("MusicBrainz answered without a list of Artists.");
  return artists.flatMap(toArtist);
}

function toArtist(hit: unknown): MusicBrainzArtist[] {
  if (typeof hit !== "object" || hit === null) return [];
  const { id, name, score, disambiguation } = hit as Record<string, unknown>;
  if (typeof score !== "number" || score < MIN_SCORE) return [];
  if (typeof id !== "string" || id === "" || typeof name !== "string" || name.trim() === "") return [];
  const artist: MusicBrainzArtist = { name, mbid: id };
  if (typeof disambiguation === "string" && disambiguation.trim() !== "") artist.disambiguation = disambiguation;
  return [artist];
}

/** The work's result, unless the signal aborts first: then its reason at once, and a late answer is ignored. */
async function untilAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  // The work's own rejection after an abort is expected and has no one to tell.
  work.catch(() => {});
  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
