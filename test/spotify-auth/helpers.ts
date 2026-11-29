// Shared fixtures and fakes for the spotify-auth tests (PRD 0004, PRD 0017): the PKCE helpers
// and the stateless Spotify calls. Shapes follow Spotify's Accounts service responses.
import { createHash } from "node:crypto";
import { vi } from "vitest";

// ---------------------------------------------------------------- constants

export const CLIENT_ID = "3f9a0c2e7b4d4e1f8a6b5c4d3e2f1a0b";
/** A redirect URI to build an authorize URL with (the value only; nothing resolves it). */
export const DEFAULT_REDIRECT_URI = "http://127.0.0.1:8888/callback";
export const AUTHORIZE_ENDPOINT = "https://accounts.spotify.com/authorize";
export const TOKEN_ENDPOINT = "https://accounts.spotify.com/api/token";
export const SCOPE = "playlist-modify-private playlist-modify-public playlist-read-private";

export const STATE = "q8Zr1xV0bT3kLmN9pQ2s";

/** RFC 7636 Appendix B test vector */
export const RFC_VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
export const RFC_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

// ---------------------------------------------------------------- Spotify responses

type ResponseFactory = () => Response | Promise<Response>;

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): ResponseFactory {
  return () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", ...headers },
    });
}

export function rateLimited(retryAfterSeconds = 2): ResponseFactory {
  return () =>
    new Response(JSON.stringify({ error: "rate_limited" }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": String(retryAfterSeconds) },
    });
}

// ---------------------------------------------------------------- fake fetch

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Headers;
  body: URLSearchParams;
  rawBody: string;
}

export function makeFakeFetch(script: ResponseFactory[]) {
  const requests: RecordedRequest[] = [];
  let i = 0;
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const rawBody = init?.body == null ? "" : String(init.body);
    requests.push({
      url,
      method: (init?.method ?? "GET").toUpperCase(),
      headers: new Headers(init?.headers),
      body: new URLSearchParams(rawBody),
      rawBody,
    });
    const next = script[i++];
    if (!next) throw new Error(`Unexpected fetch #${i} to ${url}`);
    return next();
  });
  return { fetch, requests };
}

// ---------------------------------------------------------------- misc

export function base64urlSha256(input: string): string {
  return createHash("sha256").update(input).digest("base64url");
}

/** Everything a front-end might show the user for an error. */
export function errorText(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const hint = (err as { hint?: unknown }).hint;
  return [err.name, err.message, typeof hint === "string" ? hint : "", String(err)].join("\n");
}

export async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("Expected the promise to reject, but it resolved");
}
