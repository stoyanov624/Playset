// The two settings behind Artist suggestions (C1, C2): the per-address suggestions limit and the
// operator's MusicBrainz contact, the startup line when the MusicBrainz fallback is off, and the
// MusicBrainz options the entry file hands to the core's services.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { WebConfigError, musicBrainzOptions, readWebConfig } from "../../../src/web/server/index.js";
import { CLIENT_ID, COOKIE_SECRET, HOST_ID, REQUIRED_ENV, SETLISTFM_KEY, makeHarness, makeLogger } from "./fixtures/harness";
import { MB_OFF_LINE } from "./fixtures/suggestions";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const PACKAGE_VERSION = (JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { version: string }).version;

const LIMIT_SENTENCE = "PLAYSET_SUGGEST_LIMIT must be a whole number of 1 or more.";
const CONTACT_SENTENCE = "PLAYSET_MUSICBRAINZ_CONTACT must be an email address or an https:// link.";

function configError(env: Record<string, string>): WebConfigError {
  try {
    readWebConfig(env);
  } catch (err) {
    expect(err).toBeInstanceOf(WebConfigError);
    return err as WebConfigError;
  }
  throw new Error("expected readWebConfig to throw");
}

// ---------------------------------------------------------------- AC-1

describe("readWebConfig — the suggestions limit (AC-1)", () => {
  it("AC-1: only the four required values → suggestLimit 300 and no musicBrainzContact key (C1)", () => {
    expect(readWebConfig({ ...REQUIRED_ENV })).toStrictEqual({
      setlistFmApiKey: SETLISTFM_KEY,
      spotifyClientId: CLIENT_ID,
      hostSpotifyId: HOST_ID,
      cookieSecret: COOKIE_SECRET,
      port: 3000,
      dataFile: "./data/playset.db",
      previewLimit: 30,
      createLimit: 10,
      dailyLimit: 200,
      trustProxy: false,
      suggestLimit: 300,
    });
  });

  it.each([
    ["50", 50],
    [" 1 ", 1],
    ["1", 1],
    ["100000", 100000],
  ])("AC-1: PLAYSET_SUGGEST_LIMIT=%j → suggestLimit %i", (value, limit) => {
    expect(readWebConfig({ ...REQUIRED_ENV, PLAYSET_SUGGEST_LIMIT: value }).suggestLimit).toBe(limit);
  });

  it.each([
    ["empty", ""],
    ["whitespace-only", "   "],
  ])("AC-1: an %s PLAYSET_SUGGEST_LIMIT → the default 300", (_why, value) => {
    expect(readWebConfig({ ...REQUIRED_ENV, PLAYSET_SUGGEST_LIMIT: value }).suggestLimit).toBe(300);
  });

  it.each(["0", "-5", "1.5", "300/h", "+3", "ten", "1e3"])("AC-1: PLAYSET_SUGGEST_LIMIT=%j → the limit sentence, without the value", (value) => {
    const err = configError({ ...REQUIRED_ENV, PLAYSET_SUGGEST_LIMIT: value });
    expect(err.message).toBe(`Playset can't start: ${LIMIT_SENTENCE}`);
    expect(err.message).not.toContain(value);
  });

  it("AC-1: the limit sentence comes after PLAYSET_TRUST_PROXY's", () => {
    const err = configError({ ...REQUIRED_ENV, PLAYSET_TRUST_PROXY: "yes", PLAYSET_SUGGEST_LIMIT: "0" });
    expect(err.message).toBe(`Playset can't start: PLAYSET_TRUST_PROXY must be 0 or 1. ${LIMIT_SENTENCE}`);
  });
});

// ---------------------------------------------------------------- AC-2

describe("readWebConfig — the MusicBrainz contact (AC-2)", () => {
  it.each([
    ["ops@example.org", "ops@example.org"],
    [" https://example.org/playset ", "https://example.org/playset"],
    ["https://example.org", "https://example.org"],
    ["a@b.co", "a@b.co"],
    [`https://example.org/${"a".repeat(180)}`, `https://example.org/${"a".repeat(180)}`],
  ])("AC-2: PLAYSET_MUSICBRAINZ_CONTACT=%j → musicBrainzContact %j", (value, contact) => {
    const config = readWebConfig({ ...REQUIRED_ENV, PLAYSET_MUSICBRAINZ_CONTACT: value });
    expect(config.musicBrainzContact).toBe(contact);
    expect(config.suggestLimit).toBe(300);
  });

  it("AC-2: a contact of exactly 200 characters is accepted", () => {
    const contact = `https://example.org/${"a".repeat(180)}`;
    expect(contact).toHaveLength(200);
    expect(readWebConfig({ ...REQUIRED_ENV, PLAYSET_MUSICBRAINZ_CONTACT: contact }).musicBrainzContact).toBe(contact);
  });

  it("AC-2: a contact of 201 characters is rejected (one over the boundary)", () => {
    const contact = `https://example.org/${"a".repeat(181)}`;
    expect(contact).toHaveLength(201);
    expect(configError({ ...REQUIRED_ENV, PLAYSET_MUSICBRAINZ_CONTACT: contact }).message).toBe(`Playset can't start: ${CONTACT_SENTENCE}`);
  });

  it.each([
    ["empty", ""],
    ["whitespace-only", "   "],
  ])("AC-2: an %s PLAYSET_MUSICBRAINZ_CONTACT → no musicBrainzContact key and no problem", (_why, value) => {
    const config = readWebConfig({ ...REQUIRED_ENV, PLAYSET_MUSICBRAINZ_CONTACT: value });
    expect("musicBrainzContact" in config).toBe(false);
  });

  it("AC-2: PLAYSET_MUSICBRAINZ_CONTACT missing → no musicBrainzContact key", () => {
    expect("musicBrainzContact" in readWebConfig({ ...REQUIRED_ENV })).toBe(false);
  });

  it.each([
    "ops",
    "ops@example",
    "@example.org",
    "ops@@example.org",
    "ops@.example.org",
    "ops@example.org.",
    "ops at example.org",
    "Ops (ops@example.org)",
    "http://example.org/playset",
    "https://",
    "ftp://example.org",
    "mailto:ops@example.org",
    `https://example.org/${"a".repeat(190)}`,
    `https://example.org/${"a".repeat(181)}`,
    "https://example.org/a b",
    "ops@exa mple.org",
    "https:///path",
  ])("AC-2: PLAYSET_MUSICBRAINZ_CONTACT=%j → the contact sentence, without the value", (value) => {
    const err = configError({ ...REQUIRED_ENV, PLAYSET_MUSICBRAINZ_CONTACT: value });
    expect(err.message).toBe(`Playset can't start: ${CONTACT_SENTENCE}`);
    // "https://" is part of the sentence itself, so only values the sentence doesn't hold can be checked.
    if (!CONTACT_SENTENCE.includes(value)) expect(err.message).not.toContain(value);
  });

  it("AC-2: three problems → PLAYSET_TRUST_PROXY, then the limit, then the contact; no value in the message (C1)", () => {
    const err = configError({
      ...REQUIRED_ENV,
      PLAYSET_TRUST_PROXY: "yes",
      PLAYSET_SUGGEST_LIMIT: "0",
      PLAYSET_MUSICBRAINZ_CONTACT: "Ops (ops@example.org)",
    });
    expect(err.message).toBe(
      "Playset can't start: PLAYSET_TRUST_PROXY must be 0 or 1. PLAYSET_SUGGEST_LIMIT must be a whole number of 1 or more. PLAYSET_MUSICBRAINZ_CONTACT must be an email address or an https:// link.",
    );
    expect(err.message).not.toContain("ops@example.org");
    expect(err.message).not.toContain("Ops (");
  });
});

describe("the entry file with a bad MusicBrainz contact (AC-2)", () => {
  it("AC-2: PLAYSET_MUSICBRAINZ_CONTACT=\"Ops (ops@example.org)\" → logs the contact sentence, exits with code 1, never listens", () => {
    const cwd = mkdtempSync(join(tmpdir(), "playset-web-entry-"));
    let result;
    try {
      result = spawnSync(join(repoRoot, "node_modules", ".bin", "tsx"), [join(repoRoot, "src", "web", "server", "main.ts")], {
        cwd,
        env: {
          PATH: process.env.PATH ?? "",
          HOME: cwd,
          ...REQUIRED_ENV,
          PLAYSET_WEB_PORT: "0",
          PLAYSET_MUSICBRAINZ_CONTACT: "Ops (ops@example.org)",
        },
        encoding: "utf8",
        timeout: 30_000,
      });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
    expect(result.stderr).toContain(CONTACT_SENTENCE);
    expect(result.status).toBe(1);
    const output = `${result.stdout}\n${result.stderr}`;
    expect(output).not.toContain("ops@example.org");
    expect(output).not.toContain("Playset web is running at");
  }, 40_000);
});

// ---------------------------------------------------------------- AC-3

describe("the startup line when the MusicBrainz fallback is off (AC-3)", () => {
  it("AC-3: musicBrainzOptions on a config without a MusicBrainz contact → logger.info once with exactly the fallback-off line", () => {
    const log = makeLogger();
    musicBrainzOptions(readWebConfig({ ...REQUIRED_ENV }), log.logger);
    expect(log.calls).toEqual([{ level: "info", message: MB_OFF_LINE, details: undefined }]);
  });

  it.each([
    ["empty", ""],
    ["whitespace-only", "   "],
  ])("AC-3: an %s contact counts as not set → the fallback-off line once", (_why, value) => {
    const log = makeLogger();
    musicBrainzOptions(readWebConfig({ ...REQUIRED_ENV, PLAYSET_MUSICBRAINZ_CONTACT: value }), log.logger);
    expect(log.of("info").filter((c) => c.message === MB_OFF_LINE)).toHaveLength(1);
  });

  it("AC-3: musicBrainzOptions on a config with a contact → no fallback-off line, and no log line holds the contact", () => {
    const log = makeLogger();
    musicBrainzOptions(readWebConfig({ ...REQUIRED_ENV, PLAYSET_MUSICBRAINZ_CONTACT: "ops@example.org" }), log.logger);
    expect(log.calls.filter((c) => c.message === MB_OFF_LINE)).toEqual([]);
    expect(log.allText()).not.toContain("ops@example.org");
  });

  it("AC-3: building the app without a MusicBrainz contact logs no fallback-off line", () => {
    const h = makeHarness();
    expect(h.log.calls.filter((c) => c.message.includes("MusicBrainz fallback is off"))).toEqual([]);
  });

  it("AC-3: building the app with a contact logs no line holding the contact", () => {
    const h = makeHarness({ env: { PLAYSET_MUSICBRAINZ_CONTACT: "ops@example.org" } });
    expect(h.log.calls.filter((c) => c.message === MB_OFF_LINE)).toEqual([]);
    expect(h.log.allText()).not.toContain("ops@example.org");
  });
});

// ---------------------------------------------------------------- AC-4

describe("musicBrainzOptions(config, logger) (AC-4)", () => {
  it("AC-4: a config with ops@example.org → exactly { contact, appVersion } with package.json's version (C2)", () => {
    const config = readWebConfig({ ...REQUIRED_ENV, PLAYSET_MUSICBRAINZ_CONTACT: "ops@example.org" });
    expect(musicBrainzOptions(config, makeLogger().logger)).toStrictEqual({ contact: "ops@example.org", appVersion: PACKAGE_VERSION });
  });

  it("AC-4: a trimmed https contact is handed on trimmed", () => {
    const config = readWebConfig({ ...REQUIRED_ENV, PLAYSET_MUSICBRAINZ_CONTACT: " https://example.org/playset " });
    expect(musicBrainzOptions(config, makeLogger().logger)).toStrictEqual({ contact: "https://example.org/playset", appVersion: PACKAGE_VERSION });
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["whitespace-only", "  "],
  ])("AC-4: a contact %s → undefined", (_why, value) => {
    const env: Record<string, string> = { ...REQUIRED_ENV };
    if (value !== undefined) env.PLAYSET_MUSICBRAINZ_CONTACT = value;
    expect(musicBrainzOptions(readWebConfig(env), makeLogger().logger)).toBeUndefined();
  });
});
