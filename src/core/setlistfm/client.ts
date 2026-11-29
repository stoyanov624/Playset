// The setlist.fm side of Playset: the Artist search, an Artist's setlists page by page, and a Setlist by its id.
// setlist.fm is a free, non-commercial API, so every client spaces its requests (~2 per second).
import { HttpError, createRequester, type FetchLike, type Sleep } from "../http/index.js";
import type { SetlistFmSetlist } from "../performances/index.js";
import type { SettingsStore } from "../settings/index.js";
import {
  ArtistNotFoundError,
  MissingSetlistFmApiKeyError,
  SetlistFmRateLimitError,
  SetlistFmRequestError,
  SetlistNotFoundError,
} from "./errors.js";

const API_BASE = "https://api.setlist.fm/rest/1.0";
/** Minimum gap between the starts of two requests of one client (~2 req/s). */
const MIN_REQUEST_GAP_MS = 500;
/** The first request and up to 3 retries on HTTP 429. */
const MAX_ATTEMPTS = 4;
/** At most this many Artists are offered to choose from. */
const MAX_CANDIDATES = 10;

/** An Artist as found by the setlist.fm Artist search. */
export interface ArtistCandidate {
  name: string;
  mbid: string;
  /** setlist.fm's short description; absent when none is given. */
  disambiguation?: string;
}

/** The Artists found for a typed name, and the one to take without asking, if any. */
export interface ArtistCandidates {
  /** The first results of the search, in setlist.fm's order. */
  candidates: ArtistCandidate[];
  /** The only exact match for the typed name among the whole first page; absent when none or several. */
  autoPick?: ArtistCandidate;
}

/** One page of an Artist's setlists, newest first, placeholders included. */
export interface SetlistPage {
  setlists: SetlistFmSetlist[];
  /** Whether setlist.fm has a later page. */
  hasMore: boolean;
}

export interface SetlistFmClientDeps {
  fetch: FetchLike;
  sleep: Sleep;
  now: () => number;
  /** Where the API key is read from, afresh on every request. */
  settings: SettingsStore;
}

export interface SetlistFmClient {
  /** Fetches one Setlist by its setlist.fm id, unchanged. */
  getSetlist(id: string): Promise<SetlistFmSetlist>;
  /** Searches Artists by a typed name without asking anything. */
  findArtistCandidates(name: string): Promise<ArtistCandidates>;
  /** One page of the Artist's setlists; a page setlist.fm doesn't have (HTTP 404) is empty with no more. */
  getSetlistPage(mbid: string, page: number): Promise<SetlistPage>;
}

interface SearchArtist {
  mbid: string;
  name: string;
  disambiguation?: string;
}

interface ArtistSearchPage {
  artist?: SearchArtist[];
}

/** The raw body of one setlists page, as setlist.fm sends it (parsed into a SetlistPage). */
interface SetlistsResponse {
  page?: number;
  itemsPerPage?: number;
  total?: number;
  setlist?: SetlistFmSetlist[];
}

/** Result of a GET: the parsed body, or "not found" for HTTP 404 (its meaning depends on the caller). */
type GetResult<T> = { found: true; body: T } | { found: false };

export function createSetlistFmClient(deps: SetlistFmClientDeps): SetlistFmClient {
  const knownApiKeys: string[] = [];
  const request = createRequester(
    {
      name: "setlist.fm",
      maxAttempts: MAX_ATTEMPTS,
      minIntervalMs: MIN_REQUEST_GAP_MS,
      secrets: () => knownApiKeys,
      passThroughStatuses: [404],
    },
    { fetch: deps.fetch, sleep: deps.sleep, now: deps.now },
  );

  async function apiKey(): Promise<string> {
    const { setlistfmApiKey: key } = await deps.settings.readSettings();
    if (!key) throw new MissingSetlistFmApiKeyError();
    if (!knownApiKeys.includes(key)) knownApiKeys.push(key);
    return key;
  }

  async function get<T>(path: string, params: Record<string, string> = {}): Promise<GetResult<T>> {
    const key = await apiKey();
    // A space in an Artist name is sent as %20, the way setlist.fm's own documentation writes queries.
    const query = Object.entries(params)
      .map(([name, value]) => `${encodeQueryPart(name)}=${encodeQueryPart(value)}`)
      .join("&");
    const url = `${API_BASE}${path}${query ? `?${query}` : ""}`;

    let response: Response;
    try {
      response = await request(url, {
        method: "GET",
        headers: { "x-api-key": key, Accept: "application/json", "Accept-Language": "en" },
      });
    } catch (err) {
      throw toSetlistFmError(err, path);
    }
    if (response.status === 404) return { found: false };

    try {
      return { found: true, body: (await response.json()) as T };
    } catch {
      throw new SetlistFmRequestError(path, response.status);
    }
  }

  async function getSetlist(id: string): Promise<SetlistFmSetlist> {
    const result = await get<SetlistFmSetlist>(`/setlist/${encodeURIComponent(id)}`);
    if (!result.found) throw new SetlistNotFoundError(id);
    return result.body;
  }

  async function findArtistCandidates(name: string): Promise<ArtistCandidates> {
    const typed = name.trim();
    if (typed === "") throw new ArtistNotFoundError(name);

    const result = await get<ArtistSearchPage>("/search/artists", { artistName: typed, sort: "relevance", p: "1" });
    const found = result.found ? (result.body.artist ?? []) : [];
    if (found.length === 0) throw new ArtistNotFoundError(typed);

    const all = found.map(toArtistCandidate);
    const candidates = all.slice(0, MAX_CANDIDATES);
    // A typed name that names exactly one Artist needs no choice, even when that Artist ranks past the list.
    const exact = all.filter((c) => artistNamesMatch(typed, c.name));
    return exact.length === 1 ? { candidates, autoPick: exact[0]! } : { candidates };
  }

  async function getSetlistPage(mbid: string, page: number): Promise<SetlistPage> {
    const result = await get<SetlistsResponse>(`/artist/${encodeURIComponent(mbid)}/setlists`, {
      p: String(page),
    });
    // HTTP 404 here means setlist.fm has no such page: the Artist's setlists ended before it.
    if (!result.found) return { setlists: [], hasMore: false };
    const setlists = result.body.setlist ?? [];
    return { setlists, hasMore: !isLastPage(result.body, setlists, page) };
  }

  return {
    getSetlist,
    findArtistCandidates,
    getSetlistPage,
  };
}

/**
 * True when two Artist names are an exact match after normalisation: case folded, accents removed,
 * `&` and `+` read as ` and `, whitespace trimmed and collapsed. Other punctuation still counts, so a
 * typed name only skips the Artist choice when it really names that Artist.
 */
function artistNamesMatch(a: string, b: string): boolean {
  return normaliseArtistName(a) === normaliseArtistName(b);
}

function normaliseArtistName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[&+]/g, " and ")
    .replace(/\s+/g, " ")
    .trim();
}

function toSetlistFmError(err: unknown, path: string): unknown {
  if (!(err instanceof HttpError)) return err;
  if (err.kind === "rate-limited") return new SetlistFmRateLimitError(MAX_ATTEMPTS, { cause: err });
  return new SetlistFmRequestError(path, err.status, { cause: err });
}

function toArtistCandidate(a: SearchArtist): ArtistCandidate {
  const candidate: ArtistCandidate = { name: a.name, mbid: a.mbid };
  if (a.disambiguation) candidate.disambiguation = a.disambiguation;
  return candidate;
}

/**
 * True when no later page has setlists. setlist.fm's paging totals decide it; without them only an empty
 * page is known to be the end, so a page with setlists may still have a next one.
 */
function isLastPage(body: SetlistsResponse, setlists: readonly SetlistFmSetlist[], requestedPage: number): boolean {
  const { itemsPerPage, total } = body;
  if (itemsPerPage === undefined || total === undefined) return setlists.length === 0;
  return (body.page ?? requestedPage) * itemsPerPage >= total;
}

// A typed Artist name can hold a broken character (a lone surrogate); it is still searched, with that
// character sent as U+FFFD (as URLSearchParams would), instead of crashing the query building.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function encodeQueryPart(part: string): string {
  return encodeURIComponent(part.replace(LONE_SURROGATE, "\uFFFD"));
}
