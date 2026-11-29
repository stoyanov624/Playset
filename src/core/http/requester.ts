// One request path for every Playset HTTP client, so throttling, retries on rate limits and keeping
// secrets out of errors are done once for setlist.fm and Spotify alike.
import { HttpError } from "./errors.js";

/** The part of `fetch` Playset uses; tests pass fakes. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
/** Waits the given number of milliseconds; tests pass fakes so no real time passes. */
export type Sleep = (ms: number) => Promise<void>;

/** The real wait, used wherever no Sleep is given. */
export const defaultSleep: Sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** How one client talks to one service. */
export interface RequestPolicy {
  /** The service in plain words for error messages, e.g. "setlist.fm" or "Spotify search". */
  name: string;
  /** Total number of requests sent for one call, the first included, while the answer is HTTP 429. */
  maxAttempts: number;
  /** Minimum gap between the starts of two requests of this requester. */
  minIntervalMs?: number;
  /** Values that must never appear in an error (read on every failure, so late-known secrets count). */
  secrets?: () => readonly string[];
  /** When given, a URL must start with one of these, or it is refused before any request. */
  allowedUrlPrefixes?: readonly string[];
  /** Non-2xx statuses returned to the caller as a Response instead of thrown. */
  passThroughStatuses?: readonly number[];
  /**
   * Statuses that mean the service is busy (MusicBrainz answers 503 when overloaded): thrown at once as
   * "rate-limited", never retried, and the answer's Retry-After holds back this requester's next request.
   */
  busyStatuses?: readonly number[];
}

export interface RequesterDeps {
  /** Defaults to the global `fetch`. */
  fetch?: FetchLike;
  /** Defaults to a `setTimeout`-based wait. */
  sleep?: Sleep;
  /** Defaults to `Date.now`. */
  now?: () => number;
}

/** A fetch that follows one RequestPolicy. */
export type Requester = FetchLike;

const DEFAULT_RETRY_AFTER_MS = 1000;
/** A busy service's Retry-After holds back at most this long, so one odd header cannot stall it for hours. */
const MAX_BUSY_HOLD_BACK_MS = 60_000;

/**
 * A request function for one service: throttling, retries on HTTP 429 honouring Retry-After, typed
 * HttpErrors for every failure, and secrets kept out of every error.
 */
export function createRequester(policy: RequestPolicy, deps: RequesterDeps = {}): Requester {
  const doFetch: FetchLike = deps.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  let lastStart: number | undefined;
  /** After a busy answer, the next request starts no earlier than this. */
  let heldBackUntil: number | undefined;

  /** Milliseconds until the throttle and a busy answer's hold-back allow the next start. */
  function untilTurn(): number {
    const throttle =
      policy.minIntervalMs === undefined || lastStart === undefined ? 0 : lastStart + policy.minIntervalMs - now();
    const holdBack = heldBackUntil === undefined ? 0 : heldBackUntil - now();
    return Math.max(throttle, holdBack);
  }

  /**
   * Waits `ms`, then again for as long as the throttle still asks: callers waiting together must still start
   * one gap apart.
   */
  async function waitForTurn(ms: number): Promise<void> {
    for (let wait = ms; wait > 0; wait = untilTurn()) await sleep(wait);
  }

  /** The request starts now; a busy answer's hold-back is used up by it. */
  function takeTurn(): void {
    lastStart = now();
    heldBackUntil = undefined;
  }

  const redact = (text: string): string => redactSecrets(text, secretsOf(policy));

  return async function request(url: string, init?: RequestInit): Promise<Response> {
    if (policy.allowedUrlPrefixes && !policy.allowedUrlPrefixes.some((prefix) => url.startsWith(prefix))) {
      throw new HttpError(redact(`Refused to send a ${policy.name} request to a URL outside the allowed addresses.`), {
        kind: "refused-url",
      });
    }

    let retryWaitMs = 0;
    for (let attempt = 1; ; attempt++) {
      // Only microtasks lie between the last turn check and taking the turn. Timers wake waiters one at a time and
      // microtasks run in between, so a later waiter always sees the turn an earlier one has taken.
      const wait = Math.max(0, retryWaitMs, untilTurn());
      if (wait > 0) await waitForTurn(wait);
      let response: Response;
      try {
        // A request whose caller gave up while it waited is never sent.
        init?.signal?.throwIfAborted();
        takeTurn();
        response = await doFetch(url, init);
      } catch (err) {
        throw networkError(policy, err);
      }

      if (response.status === 429) {
        if (attempt >= policy.maxAttempts) {
          throw new HttpError(redact(`${policy.name} is still rate-limiting after ${attempt} attempts (HTTP 429).`), {
            kind: "rate-limited",
            status: 429,
          });
        }
        retryWaitMs = retryAfterMs(response.headers.get("Retry-After"));
        continue;
      }
      if (policy.busyStatuses?.includes(response.status)) {
        // Each busy answer holds back on its own, so a later, shorter Retry-After never shortens an earlier one.
        const busyUntil = now() + Math.min(retryAfterMs(response.headers.get("Retry-After")), MAX_BUSY_HOLD_BACK_MS);
        heldBackUntil = Math.max(heldBackUntil ?? 0, busyUntil);
        // The busy answer's body is never read; dropping it frees the connection at once.
        void response.body?.cancel().catch(() => {});
        throw new HttpError(redact(`${policy.name} is busy (HTTP ${response.status}).`), {
          kind: "rate-limited",
          status: response.status,
        });
      }
      if (response.ok || policy.passThroughStatuses?.includes(response.status)) return response;
      throw new HttpError(redact(`${policy.name} answered with HTTP ${response.status}.`), {
        kind: "status",
        status: response.status,
      });
    }
  };
}

/** Retry-After in seconds (decimals allowed) → ms; missing, empty or unparseable → 1 s. */
function retryAfterMs(header: string | null): number {
  const value = header?.trim() ?? "";
  return /^\d+(\.\d+)?$/.test(value) ? Math.round(Number(value) * 1000) : DEFAULT_RETRY_AFTER_MS;
}

function networkError(policy: RequestPolicy, err: unknown): HttpError {
  const secrets = secretsOf(policy);
  const safe = !secrets.some((secret) => chainText(err).includes(secret));
  return new HttpError(`Could not reach ${redactSecrets(policy.name, secrets)} (network error).`, {
    kind: "network",
    cause: safe ? err : undefined,
  });
}

function secretsOf(policy: RequestPolicy): string[] {
  return (policy.secrets?.() ?? []).filter((secret) => secret !== "");
}

function redactSecrets(text: string, secrets: readonly string[]): string {
  return secrets.reduce((out, secret) => out.split(secret).join("[redacted]"), text);
}

/** Every bit of text of an error and its causes. */
function chainText(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; current !== undefined && current !== null && depth < 20; depth++) {
    parts.push(String(current));
    if (typeof current !== "object") break;
    const { message, hint, stack } = current as { message?: unknown; hint?: unknown; stack?: unknown };
    for (const part of [message, hint, stack]) if (typeof part === "string") parts.push(part);
    current = (current as { cause?: unknown }).cause;
  }
  return parts.join("\n");
}
