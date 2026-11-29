// The real API client's Artist suggestions call: the exact request, the answer parsed by the
// contract (source included), server errors, client errors and cancelling.
import { describe, expect, it, vi } from "vitest";
import { ApiCallError, createHttpApi } from "../../../../src/web/client/api/index.js";

interface SentRequest {
  path: string;
  method: string;
  headers: Headers;
  signal: AbortSignal | undefined;
}

/** A fetch that answers with `answer`, and rejects with the signal's reason when it is aborted first. */
function fakeFetch(answer: () => Response | Promise<Response>) {
  const sent: SentRequest[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : undefined;
    const raw = request ? request.url : input.toString();
    const path = raw.startsWith("/") ? raw : raw.slice(new URL(raw).origin.length);
    const headers = new Headers(request?.headers);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    const signal = init?.signal ?? request?.signal ?? undefined;
    sent.push({ path, method: (init?.method ?? request?.method ?? "GET").toUpperCase(), headers, signal });
    if (signal?.aborted) throw signal.reason;
    const aborted = new Promise<never>((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    aborted.catch(() => undefined);
    return Promise.race([answer(), aborted]);
  });
  return { fetch: fetchFn as typeof fetch, sent };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("the call did not fail");
}

async function apiError(promise: Promise<unknown>) {
  const error = await failure(promise);
  expect(error).toBeInstanceOf(ApiCallError);
  if (!(error instanceof ApiCallError)) throw error;
  return { code: error.code, message: error.message, hint: error.hint, retryAfterSeconds: error.retryAfterSeconds };
}

const NO_ANSWER = {
  code: "UPSTREAM_UNAVAILABLE",
  message: "Playset isn't answering right now.",
  hint: "Check your connection and try again in a minute.",
  retryAfterSeconds: undefined,
};
const DRIFTED = {
  code: "INTERNAL",
  message: "Something went wrong on our side.",
  hint: "Please try again in a minute.",
  retryAfterSeconds: undefined,
};

const SIGUR_ROS = {
  name: "Sigur Rós",
  mbid: "F6F2A6F3-0B3B-4C0E-8C7A-2D5E7F9A1B3C",
  disambiguation: "Icelandic post-rock band",
  source: "setlistfm",
};
const RADIOHEAD_MUSICBRAINZ = {
  name: "Radiohead",
  mbid: "a74b1b7f-71a5-4011-9441-d0b5e4122711",
  disambiguation: "English rock band",
  source: "musicbrainz",
};

describe("Artist suggestions over HTTP", () => {
  it("AC-26: sends GET /api/artist-suggestions with the name percent-encoded and Accept JSON, and parses the answer", async () => {
    const { fetch, sent } = fakeFetch(() => json(200, { artists: [SIGUR_ROS] }));
    const controller = new AbortController();
    const result = await createHttpApi({ fetch }).suggestArtists("Sigur Rós", controller.signal);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.path).toBe("/api/artist-suggestions?name=Sigur%20R%C3%B3s");
    expect(sent[0]?.method).toBe("GET");
    expect(sent[0]?.headers.get("Accept")).toBe("application/json");
    // Parsed by the contract: the mbid comes back lower-cased, source kept.
    expect(result).toStrictEqual({
      artists: [
        { name: "Sigur Rós", mbid: "f6f2a6f3-0b3b-4c0e-8c7a-2d5e7f9a1b3c", disambiguation: "Icelandic post-rock band", source: "setlistfm" },
      ],
    });
  });

  it("AC-26: passes the caller's own cancel signal to fetch", async () => {
    const { fetch, sent } = fakeFetch(() => json(200, { artists: [] }));
    const controller = new AbortController();
    await createHttpApi({ fetch }).suggestArtists("xq", controller.signal);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.signal).toBe(controller.signal);
  });

  it("AC-26: a MusicBrainz answer resolves with source musicbrainz", async () => {
    const { fetch, sent } = fakeFetch(() => json(200, { artists: [RADIOHEAD_MUSICBRAINZ] }));
    expect(await createHttpApi({ fetch }).suggestArtists("radiohed")).toStrictEqual({ artists: [RADIOHEAD_MUSICBRAINZ] });
    expect(sent[0]?.path).toBe("/api/artist-suggestions?name=radiohed");
  });

  it("AC-26: an empty answer comes back as it is", async () => {
    const { fetch } = fakeFetch(() => json(200, { artists: [] }));
    expect(await createHttpApi({ fetch }).suggestArtists("xq")).toStrictEqual({ artists: [] });
  });

  it("AC-26: the name is sent as given, without trimming", async () => {
    const { fetch, sent } = fakeFetch(() => json(200, { artists: [] }));
    await createHttpApi({ fetch }).suggestArtists(" U2 ");
    expect(sent[0]?.path).toBe("/api/artist-suggestions?name=%20U2%20");
  });

  it("AC-26: a 429 with Retry-After carries the code, message, hint and retry wait", async () => {
    const { fetch } = fakeFetch(() =>
      json(
        429,
        { error: { code: "RATE_LIMITED", message: "Too many suggestions from here.", hint: "Wait a moment, then type again." } },
        { "Retry-After": "30" },
      ),
    );
    expect(await apiError(createHttpApi({ fetch }).suggestArtists("arct"))).toEqual({
      code: "RATE_LIMITED",
      message: "Too many suggestions from here.",
      hint: "Wait a moment, then type again.",
      retryAfterSeconds: 30,
    });
  });

  it("AC-26: a 503 is UPSTREAM_UNAVAILABLE with the server's words and no retry wait", async () => {
    const { fetch } = fakeFetch(() =>
      json(503, { error: { code: "UPSTREAM_UNAVAILABLE", message: "setlist.fm isn't answering right now.", hint: "Try again in a minute." } }),
    );
    expect(await apiError(createHttpApi({ fetch }).suggestArtists("arct"))).toEqual({
      code: "UPSTREAM_UNAVAILABLE",
      message: "setlist.fm isn't answering right now.",
      hint: "Try again in a minute.",
      retryAfterSeconds: undefined,
    });
  });

  it("AC-26: a 500 with an INTERNAL error body carries the server's code, message and hint, and no retry wait", async () => {
    const { fetch } = fakeFetch(() =>
      json(
        500,
        { error: { code: "INTERNAL", message: "Something broke while asking for suggestions.", hint: "Type again in a minute." } },
        { "Retry-After": "30" },
      ),
    );
    expect(await apiError(createHttpApi({ fetch }).suggestArtists("arct"))).toEqual({
      code: "INTERNAL",
      message: "Something broke while asking for suggestions.",
      hint: "Type again in a minute.",
      retryAfterSeconds: undefined,
    });
  });

  it.each([
    ["no error object", { message: "Too many requests" }],
    ["an unknown code", { error: { code: "TEAPOT", message: "I'm a teapot." } }],
  ])("AC-26: an error answer whose JSON body has %s fails with the INTERNAL client error", async (_why, body) => {
    const { fetch } = fakeFetch(() => json(429, body, { "Retry-After": "30" }));
    expect(await apiError(createHttpApi({ fetch }).suggestArtists("arct"))).toEqual(DRIFTED);
  });

  it.each([
    ["a suggestion without source", { artists: [{ name: SIGUR_ROS.name, mbid: SIGUR_ROS.mbid }] }],
    [
      "9 suggestions",
      {
        artists: Array.from({ length: 9 }, (_unused, index) => ({
          name: `The Na ${index}`, mbid: `0b5a7c1${index}-4d2e-4f6a-9b8c-1d2e3f4a5b6c`, source: "setlistfm",
        })),
      },
    ],
  ])("AC-26: an answer with %s fails with the INTERNAL client error", async (_why, body) => {
    const { fetch } = fakeFetch(() => json(200, body));
    expect(await apiError(createHttpApi({ fetch }).suggestArtists("the na"))).toEqual(DRIFTED);
  });

  it("AC-26: a fetch that rejects (no connection) is UPSTREAM_UNAVAILABLE in Playset's words", async () => {
    const { fetch } = fakeFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(await apiError(createHttpApi({ fetch }).suggestArtists("arct"))).toEqual(NO_ANSWER);
  });

  it("AC-26: a non-JSON answer is UPSTREAM_UNAVAILABLE in Playset's words", async () => {
    const { fetch } = fakeFetch(
      () => new Response("<html>Bad Gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } }),
    );
    expect(await apiError(createHttpApi({ fetch }).suggestArtists("arct"))).toEqual(NO_ANSWER);
  });

  it("AC-26: a call cancelled before the answer rejects with the signal's reason, not an API error", async () => {
    const controller = new AbortController();
    const reason = new DOMException("The text changed", "AbortError");
    const { fetch } = fakeFetch(() => new Promise<Response>(() => undefined));
    const call = createHttpApi({ fetch }).suggestArtists("arct", controller.signal);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    controller.abort(reason);
    const error = await failure(call);
    expect(error).toBe(reason);
    expect(error).not.toBeInstanceOf(ApiCallError);
  });
});
