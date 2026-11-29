// Fakes for createRunServices (the real setlist.fm and Spotify modules wired together):
// a fake clock and sleep, and a routing fake fetch that records every request with the fake time.
// Response shapes follow setlist.fm REST 1.0 and the Spotify Web API.
// Nothing here reaches the network or opens a port.

export const NOW = 1795716000000;
export const SETLISTFM_API_KEY = "sfm-test-key-0f3c9a";

// ---------------------------------------------------------------- clock

export function makeFakeClock(start = NOW) {
  let time = start;
  const sleeps: number[] = [];
  return {
    now: () => time,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      time += ms;
    },
    advance(ms: number) {
      time += ms;
    },
    sleeps,
  };
}

// ---------------------------------------------------------------- fetch

export interface RecordedRequest {
  url: URL;
  method: string;
  headers: Headers;
  body: string | undefined;
  /** Fake clock time when the request was sent. */
  at: number;
}

export type Route = (request: RecordedRequest) => Response | Promise<Response>;

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

/** A fake fetch that answers every request through `route` and records it. */
export function makeRoutedFetch(route: Route, clock: { now(): number }) {
  const requests: RecordedRequest[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    const body = init?.body == null ? undefined : String(init.body);
    const request = { url, method, headers, body, at: clock.now() };
    requests.push(request);
    return route(request);
  };
  return { fetch, requests };
}

/** A route that fails the test on any request: nothing should be sent. */
export const noRequestExpected: Route = (request) => {
  throw new Error(`fake fetch: unexpected request to ${request.url}`);
};

// ---------------------------------------------------------------- Spotify responses

export function spotifyTrack(id: string, name: string, artist: string, album: string) {
  return {
    uri: `spotify:track:${id}`,
    id,
    name,
    artists: [{ name: artist }],
    album: { name: album },
  };
}

export const searchPayload = (...items: ReturnType<typeof spotifyTrack>[]) => ({ tracks: { items } });
