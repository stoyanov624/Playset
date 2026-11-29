// Real typed errors, produced by calling the core with fakes (fake fetch, fake sleep, an empty
// memory settings store). Nothing here reaches the network: every fetch is answered by a canned
// Spotify response, or must not happen at all.
import { createMemorySettingsStore, createRunServices } from "../../../src/core/index.js";
import { createSpotifyTrackSearch } from "../../../src/core/matching";
import { TOKEN } from "./fake-services";

type Answer = () => Response;

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Answer => () =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

/** A fake fetch: answers from the script in order, repeating the last answer when it runs out. */
function scriptedFetch(script: Answer[]) {
  let i = 0;
  return async (_input: string | URL | Request, _init?: RequestInit): Promise<Response> => {
    const answer = script[Math.min(i, script.length - 1)];
    i++;
    if (!answer) throw new Error("fake fetch: no answer");
    return answer();
  };
}

const noSleep = async (_ms: number): Promise<void> => {};
const fixedNow = () => 1795716000000;

async function capture(work: () => unknown): Promise<Error> {
  try {
    await work();
  } catch (err) {
    return err as Error;
  }
  throw new Error("expected the call to fail, but it succeeded");
}

// ---------------------------------------------------------------- PRD 0005

/** The missing-setlist.fm-key error: the real services with no key in the settings store. */
export const missingSetlistFmApiKeyError = () =>
  capture(() =>
    createRunServices({
      fetch: async () => {
        throw new Error("fake fetch: no request expected without a setlist.fm key");
      },
      sleep: noSleep,
      now: fixedNow,
      settings: createMemorySettingsStore(),
    }).getSetlist("63a5e2b7"),
  );

// ---------------------------------------------------------------- PRD 0003

export const spotifySearchRateLimitError = () =>
  capture(() =>
    createSpotifyTrackSearch({
      accessToken: TOKEN,
      fetch: scriptedFetch([json(429, { error: { status: 429 } }, { "Retry-After": "1" })]),
      sleep: noSleep,
    }).searchTracks('track:"505" artist:"Arctic Monkeys"', 10),
  );
