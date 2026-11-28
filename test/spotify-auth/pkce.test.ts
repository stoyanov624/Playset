import { describe, expect, it } from "vitest";
import {
  CODE_CHALLENGE_METHOD,
  buildAuthorizeUrl,
  computeCodeChallenge,
  generateCodeVerifier,
  generateState,
} from "../../src/core/spotify-auth";
import {
  AUTHORIZE_ENDPOINT,
  CLIENT_ID,
  DEFAULT_REDIRECT_URI,
  RFC_CHALLENGE,
  RFC_VERIFIER,
  SCOPE,
  STATE,
  base64urlSha256,
} from "./helpers";

const VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;
const URL_SAFE_STATE_PATTERN = /^[A-Za-z0-9\-._~]{16,}$/;

describe("PKCE code verifier", () => {
  it("AC-7: the code verifier is 43-128 unreserved characters", async () => {
    for (let i = 0; i < 20; i++) {
      const verifier = await generateCodeVerifier();
      expect(verifier).toMatch(VERIFIER_PATTERN);
    }
  });

  it("AC-7: the code verifier is different each time", async () => {
    const verifiers = new Set<string>();
    for (let i = 0; i < 20; i++) verifiers.add(await generateCodeVerifier());
    expect(verifiers.size).toBe(20);
  });
});

describe("PKCE code challenge", () => {
  it("AC-8: matches the RFC 7636 Appendix B test vector", async () => {
    expect(await computeCodeChallenge(RFC_VERIFIER)).toBe(RFC_CHALLENGE);
  });

  it("AC-8: is base64url without padding and the method is S256", async () => {
    expect(CODE_CHALLENGE_METHOD).toBe("S256");
    for (let i = 0; i < 20; i++) {
      const verifier = await generateCodeVerifier();
      const challenge = await computeCodeChallenge(verifier);
      expect(challenge).toBe(base64urlSha256(verifier));
      expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(challenge).not.toMatch(/[=+/]/);
    }
  });
});

describe("state", () => {
  it("AC-9: the state is URL-safe and at least 16 characters", async () => {
    for (let i = 0; i < 20; i++) {
      expect(await generateState()).toMatch(URL_SAFE_STATE_PATTERN);
    }
  });

  it("AC-9: the state is different each time", async () => {
    const states = new Set<string>();
    for (let i = 0; i < 20; i++) states.add(await generateState());
    expect(states.size).toBe(20);
  });
});

describe("authorize URL", () => {
  it("AC-10: points at Spotify's authorize endpoint with exactly the required query parameters", () => {
    const url = buildAuthorizeUrl({
      clientId: CLIENT_ID,
      redirectUri: DEFAULT_REDIRECT_URI,
      state: STATE,
      codeChallenge: RFC_CHALLENGE,
    });
    const parsed = new URL(url);
    expect(`${parsed.origin}${parsed.pathname}`).toBe(AUTHORIZE_ENDPOINT);
    expect([...parsed.searchParams.keys()].sort()).toEqual(
      ["client_id", "code_challenge", "code_challenge_method", "redirect_uri", "response_type", "scope", "state"].sort(),
    );
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      client_id: CLIENT_ID,
      response_type: "code",
      redirect_uri: DEFAULT_REDIRECT_URI,
      scope: SCOPE,
      state: STATE,
      code_challenge_method: "S256",
      code_challenge: RFC_CHALLENGE,
    });
  });

  it("AC-10: URL-encodes the redirect URI and the scope", () => {
    const url = buildAuthorizeUrl({
      clientId: CLIENT_ID,
      redirectUri: DEFAULT_REDIRECT_URI,
      state: STATE,
      codeChallenge: RFC_CHALLENGE,
    });
    expect(url).toContain("redirect_uri=http%3A%2F%2F127.0.0.1%3A8888%2Fcallback");
    expect(url).toMatch(
      /scope=playlist-modify-private(\+|%20)playlist-modify-public(\+|%20)playlist-read-private(&|$)/,
    );
  });

  it("AC-10: contains no client secret", () => {
    const url = buildAuthorizeUrl({
      clientId: CLIENT_ID,
      redirectUri: DEFAULT_REDIRECT_URI,
      state: STATE,
      codeChallenge: RFC_CHALLENGE,
    });
    expect(url.toLowerCase()).not.toContain("secret");
  });
});
