// The steps with the run's services:
// - the real services the core builds also search Artists without a chooser and fetch one Setlist
//   page (AC-1, AC-3, AC-4, AC-6);
// - getSetlist needs only its own service and passes its input on exactly (AC-9).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createMemorySettingsStore, createRunServices } from "../../src/core/index.js";
import { findArtists, getSetlist, listSetlists, type RunServices } from "../../src/core/run/index.js";
import { captureError } from "./fixtures/call-recorder";
import { pearlJamPortland } from "./fixtures/incomplete-setlists";
import { missingSetlistFmApiKeyError } from "./fixtures/typed-errors";
import { NOW, SETLISTFM_API_KEY, json, makeFakeClock, makeRoutedFetch, type Route } from "./fixtures/real-service-fakes";

const setlistFmFixtures = join(dirname(fileURLToPath(import.meta.url)), "..", "setlistfm", "fixtures");
const readSetlistFm = (file: string) => JSON.parse(readFileSync(join(setlistFmFixtures, file), "utf8"));

const PEARL_JAM_MBID = "83b9cbe7-9857-49e2-ab8e-b57b01038103";

function realServices(route: Route, apiKey: string | null = SETLISTFM_API_KEY) {
  const clock = makeFakeClock();
  const http = makeRoutedFetch(route, clock);
  const services = createRunServices({
    fetch: http.fetch,
    sleep: clock.sleep,
    now: clock.now,
    settings: createMemorySettingsStore(apiKey === null ? undefined : { settings: { setlistfmApiKey: apiKey } }),
  });
  return { services, http };
}

const pearlJamRoute: Route = (request) => {
  if (request.url.pathname === "/rest/1.0/search/artists") return json(200, readSetlistFm("search-pearl-jam.json"));
  if (request.url.pathname === `/rest/1.0/artist/${PEARL_JAM_MBID}/setlists`) {
    return json(200, readSetlistFm("setlists-pearl-jam-p1.json"));
  }
  return json(404, { code: 404, status: "Not Found", message: "not found" });
};

// ---------------------------------------------------------------- the real services

describe("the real services the core builds — the new setlist.fm services", () => {
  it("AC-1: findArtists works on createRunServices: one Artist search, candidates and autoPick", async () => {
    const { services, http } = realServices(pearlJamRoute);
    const result = await findArtists(services, "Pearl Jam");
    expect(result.candidates).toStrictEqual([
      { name: "Pearl Jam", mbid: PEARL_JAM_MBID, source: "setlistfm" },
      { name: "Pearl Jam Tribute", mbid: "6c3b9f2e-1a4d-4e8b-9f0a-2b3c4d5e6f70", source: "setlistfm" },
    ]);
    expect(result.autoPick).toStrictEqual({ name: "Pearl Jam", mbid: PEARL_JAM_MBID, source: "setlistfm" });
    expect(http.requests).toHaveLength(1);
    const [search] = http.requests;
    expect(search!.method).toBe("GET");
    expect(`${search!.url.origin}${search!.url.pathname}`).toBe("https://api.setlist.fm/rest/1.0/search/artists");
    expect(search!.url.search).toBe("?artistName=Pearl%20Jam&sort=relevance&p=1");
    expect(search!.headers.get("x-api-key")).toBe(SETLISTFM_API_KEY);
    expect(search!.headers.get("Accept")).toBe("application/json");
  });

  it("AC-4: listSetlists works on createRunServices: one page request, setlist.fm's rules (key header, 500 ms apart)", async () => {
    const { services, http } = realServices(pearlJamRoute);
    await findArtists(services, "Pearl Jam");
    const page = await listSetlists(services, PEARL_JAM_MBID, 1);
    expect(page.setlists.map((s: { id: string }) => s.id)).toEqual(["2bf1c8e4", "6bf1b3d0", "3bf1a7c2"]);
    expect(page.hasMore).toBe(true);
    expect(http.requests.map((r) => `${r.url.pathname}${r.url.search}`)).toEqual([
      expect.stringMatching(/^\/rest\/1\.0\/search\/artists\?/),
      `/rest/1.0/artist/${PEARL_JAM_MBID}/setlists?p=1`,
    ]);
    expect(http.requests[1]!.method).toBe("GET");
    expect(http.requests[1]!.url.origin).toBe("https://api.setlist.fm");
    expect(http.requests[1]!.headers.get("x-api-key")).toBe(SETLISTFM_API_KEY);
    expect(http.requests[1]!.headers.get("Accept")).toBe("application/json");
    expect(http.requests[0]!.at).toBe(NOW);
    expect(http.requests[1]!.at - http.requests[0]!.at).toBeGreaterThanOrEqual(500);
  });

  it("AC-3, AC-6: without an API key the new services raise the missing-API-key error on first use, with no request", async () => {
    const expected = await missingSetlistFmApiKeyError();
    const { services, http } = realServices(pearlJamRoute, null);
    const findErr = await captureError(findArtists(services, "Pearl Jam"));
    expect((findErr as Error).constructor).toBe(expected.constructor);
    expect((findErr as Error).message).toBe(expected.message);
    const listErr = await captureError(listSetlists(services, PEARL_JAM_MBID, 1));
    expect((listErr as Error).constructor).toBe(expected.constructor);
    expect((listErr as Error).message).toBe(expected.message);
    expect(http.requests).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-9 with only its own service

describe("getSetlist passes its input on to its one service", () => {
  it("AC-9: a services object with only getSetlist is enough; it gets exactly the setlist id, once, and its Setlist comes back unchanged", async () => {
    const asked: string[] = [];
    const answer = pearlJamPortland();
    const onlyGetSetlist: Pick<RunServices, "getSetlist"> = {
      async getSetlist(setlistId) {
        asked.push(setlistId);
        return answer;
      },
    };
    const setlist = await getSetlist(onlyGetSetlist, "2bf1c8e4");
    expect(asked).toEqual(["2bf1c8e4"]);
    expect(setlist).toBe(answer);
    expect(setlist).toEqual(pearlJamPortland());
  });
});
