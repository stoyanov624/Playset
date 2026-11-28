// createRunServices: the core builds the real RunServices (setlist.fm client, Match search,
// creation) from injected fetch / sleep / clock / settings store, so the web wires them the one
// way. Fakes only: no network, no port, no config dir (every test passes a memory settings store).
import { describe, expect, it } from "vitest";
import {
  PlaysetError,
  createMemorySettingsStore,
  createRunServices,
  type Performance,
  type Show,
} from "../../src/core/index.js";
import { fixtureA, fixtureAShow, FIXTURE_A_PLAYLIST_NAME } from "./fixtures/setlists";
import { missingSetlistFmApiKeyError } from "./fixtures/typed-errors";
import { captureError } from "./fixtures/call-recorder";
import {
  NOW,
  SETLISTFM_API_KEY,
  json,
  makeFakeClock,
  makeRoutedFetch,
  noRequestExpected,
  searchPayload,
  spotifyTrack,
  type Route,
} from "./fixtures/real-service-fakes";

const TOKEN = "BQD-test-token";

const brianstorm = {
  position: 3,
  title: "Brianstorm",
  artist: "Arctic Monkeys",
  setLabel: "main",
  isTape: false,
} as unknown as Performance;

const untitled = {
  position: 1,
  title: "Untitled New Song",
  artist: "Muse",
  setLabel: "main",
  isTape: false,
} as unknown as Performance;

function setup(opts: {
  route?: Route;
  settings?: Parameters<typeof createMemorySettingsStore>[0];
} = {}) {
  const clock = makeFakeClock();
  const http = makeRoutedFetch(opts.route ?? noRequestExpected, clock);
  const settings = createMemorySettingsStore(opts.settings);
  const build = () =>
    createRunServices({
      fetch: http.fetch,
      sleep: clock.sleep,
      now: clock.now,
      settings,
    });
  return { build, clock, http, settings };
}

const setlistFmRoute: Route = (request) => {
  if (request.url.hostname === "api.setlist.fm" && request.url.pathname.startsWith("/rest/1.0/setlist/")) {
    return json(200, fixtureA());
  }
  return json(404, { code: 404, status: "Not Found", message: "not found" });
};

// ---------------------------------------------------------------- setlist.fm

describe("createRunServices — the setlist.fm client", () => {
  it("building the services with no setlist.fm API key anywhere throws nothing and sends nothing", () => {
    const t = setup();
    expect(() => t.build()).not.toThrow();
    expect(t.http.requests).toEqual([]);
  });

  it("the missing-API-key error appears only when getSetlist is first called, with no request sent", async () => {
    const expected = await missingSetlistFmApiKeyError();
    const t = setup();
    const services = t.build();
    const err = await captureError(services.getSetlist("63a5e2b7"));
    expect(err).toBeInstanceOf(PlaysetError);
    expect((err as Error).constructor).toBe(expected.constructor);
    expect((err as Error).message).toBe(expected.message);
    expect(t.http.requests).toEqual([]);
  });

  it("the missing-API-key error appears only when the Artist lookup is first called, with no request sent", async () => {
    const expected = await missingSetlistFmApiKeyError();
    const t = setup();
    const services = t.build();
    const err = await captureError(services.findArtistCandidates("Arctic Monkeys"));
    expect((err as Error).constructor).toBe(expected.constructor);
    expect(t.http.requests).toEqual([]);
  });

  it("uses the API key from the settings store and fetches the Setlist by id", async () => {
    const t = setup({ route: setlistFmRoute, settings: { settings: { setlistfmApiKey: SETLISTFM_API_KEY } } });
    const services = t.build();
    const setlist = await services.getSetlist("63a5e2b7");
    expect((setlist as unknown as { id: string }).id).toBe("63a5e2b7");
    expect(t.http.requests).toHaveLength(1);
    expect(t.http.requests[0]!.url.pathname).toBe("/rest/1.0/setlist/63a5e2b7");
    expect(t.http.requests[0]!.headers.get("x-api-key")).toBe(SETLISTFM_API_KEY);
  });

  it("two calls share one client: their setlist.fm requests are at least 500 ms apart on the fake clock", async () => {
    const t = setup({ route: setlistFmRoute, settings: { settings: { setlistfmApiKey: SETLISTFM_API_KEY } } });
    const services = t.build();
    await services.getSetlist("63a5e2b7");
    await services.getSetlist("63a5e2b7");
    const times = t.http.requests.map((r) => r.at);
    expect(times).toHaveLength(2);
    expect(times[0]).toBe(NOW);
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(500);
  });

});

// ---------------------------------------------------------------- Match search

describe("createRunServices — findMatch", () => {
  it("searches Spotify with the given access token and returns the Match", async () => {
    const t = setup({
      route: (request) =>
        request.url.pathname === "/v1/search"
          ? json(200, searchPayload(spotifyTrack("2PYNLpcbVSE1hzFg4Ofmd9", "Brianstorm", "Arctic Monkeys", "Favourite Worst Nightmare")))
          : json(404, undefined),
    });
    const outcome = await t.build().findMatch(brianstorm, TOKEN);
    expect(outcome).toMatchObject({ kind: "match", uri: "spotify:track:2PYNLpcbVSE1hzFg4Ofmd9", name: "Brianstorm" });
    expect(t.http.requests.length).toBeGreaterThan(0);
    for (const request of t.http.requests) {
      expect(request.url.origin + request.url.pathname).toBe("https://api.spotify.com/v1/search");
      expect(request.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
    }
    expect(t.http.requests[0]!.url.searchParams.get("q")).toBe('track:"Brianstorm" artist:"Arctic Monkeys"');
  });

  it("returns a Miss when Spotify finds nothing, still sending the given token", async () => {
    const t = setup({ route: () => json(200, searchPayload()) });
    const outcome = await t.build().findMatch(untitled, "BQD-other-token");
    expect(outcome.kind).toBe("miss");
    expect(t.http.requests.length).toBeGreaterThan(0);
    for (const request of t.http.requests) expect(request.headers.get("Authorization")).toBe("Bearer BQD-other-token");
  });
});

// ---------------------------------------------------------------- creation

describe("createRunServices — createSetlistPlaylist", () => {
  it("createSetlistPlaylist creates the playlist with the given token and visibility, adds the Matches and returns the share link", async () => {
    const id = "7GhIjKlMnOpQrStUvWxYzA";
    const t = setup({
      route: (request) => {
        if (request.url.pathname === "/v1/me/playlists" && request.method === "POST") {
          return json(201, {
            id,
            name: FIXTURE_A_PLAYLIST_NAME,
            public: false,
            uri: `spotify:playlist:${id}`,
            external_urls: { spotify: `https://open.spotify.com/playlist/${id}` },
          });
        }
        if (request.url.pathname === `/v1/playlists/${id}/items` && request.method === "POST") {
          return json(201, { snapshot_id: "AAAAAgAAAAA" });
        }
        return json(404, undefined);
      },
    });
    const matches = [
      { kind: "match", uri: "spotify:track:2PYNLpcbVSE1hzFg4Ofmd9", id: "2PYNLpcbVSE1hzFg4Ofmd9", name: "Brianstorm", artists: ["Arctic Monkeys"], album: "Favourite Worst Nightmare", live: false },
    ];
    const playlist = await t.build().createSetlistPlaylist(fixtureAShow as Show, matches as never, { accessToken: TOKEN, public: false });
    expect(playlist.shareUrl).toBe(`https://open.spotify.com/playlist/${id}`);
    const create = t.http.requests[0]!;
    expect(create.method).toBe("POST");
    expect(create.url.pathname).toBe("/v1/me/playlists");
    expect(create.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(create.body!)).toMatchObject({ name: FIXTURE_A_PLAYLIST_NAME, public: false });
    for (const request of t.http.requests) expect(request.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
  });
});
