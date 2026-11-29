// A "busy" status in a request policy (MusicBrainz answers 503 when it is overloaded or rate-limits):
// thrown at once as a rate-limited HttpError, never retried, and its Retry-After holds back the
// requester's next request. Policies without a busy status (setlist.fm, Spotify) are unchanged.
import { describe, expect, it } from "vitest";
import { HttpError, PlaysetError, createRequester, type RequestPolicy } from "../../src/core/http/index.js";
import { T0, captureError, fakeClock, ok, scriptedFetch, tooManyRequests, type Answer } from "./fixtures/fakes";

const MB_URL = "https://musicbrainz.org/ws/2/artist?query=radiohed~&fmt=json&limit=8";
const SETLISTFM_URL = "https://api.setlist.fm/rest/1.0/setlist/63a5e2b7";

const busy = (retryAfter: string | null, advance?: number): Answer => ({
  status: 503,
  body: { error: "The MusicBrainz web server is currently busy. Please try again later." },
  ...(retryAfter === null ? {} : { headers: { "retry-after": retryAfter } }),
  ...(advance === undefined ? {} : { advance }),
});

/** The busy option is named `busyStatuses` (like `passThroughStatuses`): the statuses that mean "busy". */
function setup(policy: Partial<RequestPolicy> & { busyStatuses?: number[] }, answers: Answer[]) {
  const clock = fakeClock();
  const { fetch, calls } = scriptedFetch(answers, clock);
  const request = createRequester(
    { name: "MusicBrainz", maxAttempts: 1, ...policy } as RequestPolicy,
    { fetch, sleep: clock.sleep, now: clock.now },
  );
  return { request, calls, clock };
}

const positive = (sleeps: number[]) => sleeps.filter((ms) => ms > 0);

describe("createRequester — a busy status (T1)", () => {
  it("AC-9: a busy 503 throws a rate-limited HttpError with status 503 at once: 1 request, no wait", async () => {
    const { request, calls, clock } = setup({ busyStatuses: [503], minIntervalMs: 1100 }, [busy("3"), ok()]);

    const err = await captureError(() => request(MB_URL));

    expect(err).toBeInstanceOf(HttpError);
    expect(err).toBeInstanceOf(PlaysetError);
    expect((err as HttpError).kind).toBe("rate-limited");
    expect((err as HttpError).status).toBe(503);
    expect(calls).toHaveLength(1);
    expect(positive(clock.sleeps)).toEqual([]);
  });

  it("AC-9: a busy 503 is not retried even when the policy allows 4 attempts", async () => {
    const { request, calls, clock } = setup({ busyStatuses: [503], maxAttempts: 4 }, [busy("1"), ok(), ok()]);

    const err = await captureError(() => request(MB_URL));

    expect((err as HttpError).kind).toBe("rate-limited");
    expect(calls).toHaveLength(1);
    expect(positive(clock.sleeps)).toEqual([]);
  });

  it("AC-9: Retry-After: 3 delays the next request to at least 3000 ms after the busy answer arrived", async () => {
    // the busy answer arrives 200 ms after its request started
    const { request, calls } = setup({ busyStatuses: [503], minIntervalMs: 1100 }, [busy("3", 200), ok({ artists: [] })]);

    await captureError(() => request(MB_URL));
    const res = await request(MB_URL);

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.at).toBe(T0);
    expect(calls[1]!.at).toBeGreaterThanOrEqual(T0 + 200 + 3000);
  });

  it("AC-9: a decimal Retry-After (1.5) is honoured for the next request", async () => {
    const { request, calls } = setup({ busyStatuses: [503] }, [busy("1.5"), ok()]);

    await captureError(() => request(MB_URL));
    await request(MB_URL);

    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(1500);
  });

  it("AC-9: without Retry-After the next request is held back 1 s by default", async () => {
    const { request, calls } = setup({ busyStatuses: [503] }, [busy(null), ok()]);

    await captureError(() => request(MB_URL));
    await request(MB_URL);

    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(1000);
  });

  it("AC-9: a Retry-After that is not a number counts as 1 s", async () => {
    const { request, calls } = setup({ busyStatuses: [503] }, [busy("later"), ok()]);

    await captureError(() => request(MB_URL));
    await request(MB_URL);

    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(1000);
  });

  it("AC-9: the hold-back comes on top of the minimum gap: the next request is no earlier than either", async () => {
    const { request, calls } = setup({ busyStatuses: [503], minIntervalMs: 1100 }, [busy("0.5"), ok()]);

    await captureError(() => request(MB_URL));
    await request(MB_URL);

    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(1100);
  });

  it("AC-9: the hold-back applies to the next request only; the one after waits only for the minimum gap", async () => {
    const { request, calls } = setup({ busyStatuses: [503], minIntervalMs: 1100 }, [busy("4"), ok(), ok()]);

    await captureError(() => request(MB_URL));
    await request(MB_URL);
    await request(MB_URL);

    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(4000);
    expect(calls[2]!.at - calls[1]!.at).toBeGreaterThanOrEqual(1100);
    expect(calls[2]!.at - calls[1]!.at).toBeLessThan(4000);
  });

  it("AC-9: a busy answer's Retry-After over 60 s holds back the next request for 60 s", async () => {
    // Retry-After: 3600 (one hour); the busy answer arrives 200 ms after its request started
    const { request, calls } = setup({ busyStatuses: [503], minIntervalMs: 1100 }, [busy("3600", 200), ok({ artists: [] })]);

    await captureError(() => request(MB_URL));
    const res = await request(MB_URL);

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.at).toBeGreaterThanOrEqual(T0 + 200 + 60_000);
    expect(calls[1]!.at).toBeLessThan(T0 + 200 + 61_000);
  });

  it("AC-9: a later busy answer with a shorter Retry-After does not shorten the hold-back", async () => {
    // Two requests in flight; each answer is released by hand at a chosen clock time.
    const clock = fakeClock();
    const calls: { at: number; answer: (res: Response) => void }[] = [];
    const fetch = (_input: string): Promise<Response> =>
      new Promise((resolve) => calls.push({ at: clock.now(), answer: resolve }));
    const busyResponse = (retryAfter: string) =>
      new Response(JSON.stringify({ error: "The MusicBrainz web server is currently busy. Please try again later." }), {
        status: 503,
        headers: { "Content-Type": "application/json", "retry-after": retryAfter },
      });
    const request = createRequester(
      { name: "MusicBrainz", maxAttempts: 1, minIntervalMs: 1100, busyStatuses: [503] } as RequestPolicy,
      { fetch, sleep: clock.sleep, now: clock.now },
    );
    const settle = async (count: number) => {
      for (let i = 0; i < 50 && calls.length < count; i++) await new Promise((r) => setTimeout(r, 0));
    };

    const first = captureError(() => request(MB_URL));
    const second = captureError(() => request(MB_URL));
    await settle(2);
    expect(calls.map((c) => c.at - T0)).toEqual([0, 1100]);

    clock.advance(T0 + 2000 - clock.now());
    calls[0]!.answer(busyResponse("30")); // holds back until t = 32000
    expect(((await first) as HttpError).status).toBe(503);

    clock.advance(T0 + 2500 - clock.now());
    calls[1]!.answer(busyResponse("1")); // would only hold back until t = 3500
    expect(((await second) as HttpError).status).toBe(503);

    const third = request(MB_URL);
    await settle(3);
    expect(calls).toHaveLength(3);
    expect(calls[2]!.at).toBeGreaterThanOrEqual(T0 + 32_000);
    calls[2]!.answer(new Response(JSON.stringify({ artists: [] }), { status: 200 }));
    expect((await third).status).toBe(200);
  });

  it("AC-9: with a busy status, 429 handling is unchanged (Retry-After: 2 is waited for, then resent)", async () => {
    const { request, calls, clock } = setup({ busyStatuses: [503], maxAttempts: 4 }, [tooManyRequests("2"), ok({ artists: [] })]);

    const res = await request(MB_URL);

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(clock.sleeps).toContain(2000);
  });

  it("AC-9: with a busy status, a non-busy status (500) is still the plain status error", async () => {
    const { request, calls } = setup({ busyStatuses: [503] }, [{ status: 500 }, ok()]);

    const err = await captureError(() => request(MB_URL));

    expect((err as HttpError).kind).toBe("status");
    expect((err as HttpError).status).toBe(500);
    expect(calls).toHaveLength(1);
  });
});

describe("createRequester — no busy status (setlist.fm, Spotify)", () => {
  it("AC-9: a policy with no busy status keeps 503 as the existing \"status\" HttpError, with no hold-back", async () => {
    const { request, calls, clock } = setup(
      { name: "setlist.fm", maxAttempts: 4, minIntervalMs: 500 },
      [{ status: 503, body: "" }, ok()],
    );

    const err = await captureError(() => request(SETLISTFM_URL));

    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).kind).toBe("status");
    expect((err as HttpError).status).toBe(503);
    expect(calls).toHaveLength(1);
    expect(positive(clock.sleeps)).toEqual([]);

    await request(SETLISTFM_URL);
    expect(calls[1]!.at - calls[0]!.at).toBe(500);
  });
});
