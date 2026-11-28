// The web app is the only front-end: no CLI is left, the core keeps only what the web uses, and
// settings live only in memory. Checked on the repository itself (paths, package.json, the Vite
// config, the text of src/ and test/), on the core's exports and on the types of the real services.
// No network; the only fetch is a fake that must not be called.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, expectTypeOf, it } from "vitest";
import * as core from "../../src/core/index.js";
import {
  createMemorySettingsStore,
  createRunServices,
  type ArtistCandidate,
  type ArtistCandidates,
  type CreateOrUpdateResult,
  type HostPlaylistServices,
  type IncompleteStatus,
  type Match,
  type MatchOutcome,
  type MatchPreview,
  type NotAdded,
  type Performance,
  type PreparedSetlist,
  type PrepareSetlistOptions,
  type PreviewRow,
  type RunServices,
  type SetlistBrowsingServices,
  type SetlistFmSetlist,
  type SetlistPlaylistRecord,
  type SetlistPlaylistRecords,
  type SetlistSummaryPage,
  type Show,
  type SpotifyAccount,
  type TokenGrant,
} from "../../src/core/index.js";
import * as settingsModule from "../../src/core/settings/index.js";
import { MissingSetlistFmApiKeyError } from "../../src/core/setlistfm";

const THIS_FILE = fileURLToPath(import.meta.url);
const ROOT = join(dirname(THIS_FILE), "..", "..");
const at = (...parts: string[]) => join(ROOT, ...parts);

/** Every file under `dir` (recursively), as absolute paths. */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else out.push(path);
  }
  return out;
}

/** "file: word" for every file under `dirs` whose text contains one of `words`; this file is skipped. */
function occurrences(dirs: string[], words: string[]): string[] {
  const found: string[] = [];
  for (const dir of dirs) {
    if (!existsSync(at(dir))) continue;
    for (const file of filesUnder(at(dir))) {
      if (file === THIS_FILE) continue;
      const text = readFileSync(file, "utf8");
      for (const word of words) {
        if (text.includes(word)) found.push(`${relative(ROOT, file).split(sep).join("/")}: ${word}`);
      }
    }
  }
  return found;
}

// The forbidden names are built from parts so this file never names them itself.
const j = (...parts: string[]) => parts.join("");

const SIX_SERVICES = [
  "createSetlistPlaylist",
  "findArtistCandidates",
  "findMatch",
  "getSetlist",
  "getSetlistPage",
  "updateSetlistPlaylist",
] as const;
type SixServices = (typeof SIX_SERVICES)[number];

const T0 = 1795716000000;

/** The real services with an empty memory settings store and a fetch that records every call. */
function servicesWithoutKey() {
  const requests: string[] = [];
  const build = () =>
    createRunServices({
      fetch: async (input: string | URL | Request) => {
        requests.push(input instanceof Request ? input.url : String(input));
        throw new Error("fake fetch: no request expected without a setlist.fm key");
      },
      sleep: async () => {},
      now: () => T0,
      settings: createMemorySettingsStore(),
    });
  return { build, requests };
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("Expected the call to fail, but it succeeded");
}

// ---------------------------------------------------------------- AC-8

describe("no CLI (X1)", () => {
  it("AC-8: the CLI source and test folders do not exist", () => {
    expect(existsSync(at("src", "cli"))).toBe(false);
    expect(existsSync(at("test", "cli"))).toBe(false);
  });

  it("AC-8: package.json has no bin entry and no dev script, and builds only the web client", () => {
    const pkg = JSON.parse(readFileSync(at("package.json"), "utf8")) as {
      bin?: unknown;
      scripts: Record<string, string>;
    };
    expect("bin" in pkg).toBe(false);
    expect("dev" in pkg.scripts).toBe(false);
    expect(pkg.scripts.build).toBe("vite build --config vite.client.config.ts");
  });

  it("AC-8: neither CLI dependency (argument parser, prompts) is in package.json or the lockfile; tsx stays", () => {
    const pkg = JSON.parse(readFileSync(at("package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const all = { ...pkg.dependencies, ...pkg.devDependencies };
    const removed = [j("comm", "ander"), j("@inq", "uirer/prompts")];
    for (const name of removed) expect(Object.keys(all)).not.toContain(name);
    expect(Object.keys(all)).toContain("tsx");

    const lock = JSON.parse(readFileSync(at("package-lock.json"), "utf8")) as {
      packages: Record<string, { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>;
    };
    const root = lock.packages[""]!;
    const locked = { ...root.dependencies, ...root.devDependencies };
    for (const name of removed) expect(Object.keys(locked)).not.toContain(name);
    expect(Object.keys(locked)).toContain("tsx");
  });

  it("AC-8: vite.config.ts has no build block, and its test block is unchanged", async () => {
    const config = (await import("../../vite.config")).default as Record<string, unknown>;
    expect("build" in config).toBe(false);
    expect(config.test).toEqual({
      globals: true,
      passWithNoTests: true,
      projects: [
        {
          extends: true,
          test: {
            name: "node",
            include: ["src/**/*.test.ts", "test/**/*.test.ts"],
            exclude: ["test/web/client/**"],
            environment: "node",
          },
        },
        {
          extends: true,
          test: {
            name: "client",
            include: ["test/web/client/**/*.test.{ts,tsx}"],
            environment: "jsdom",
            setupFiles: ["test/web/client/setup.ts"],
          },
        },
      ],
    });
  });
});

// ---------------------------------------------------------------- AC-9

describe("no CLI-only code left in src/ and test/ (X1)", () => {
  it("AC-9: none of the CLI-only names appears anywhere in src/ or test/", () => {
    const words = [
      j("src", "/cli"),
      j("run", "Playset"),
      j("find", "LatestSetlist"),
      j("start", "CallbackReceiver"),
      j("start", "LoopbackReceiver"),
      j("find", "PlaylistsNamed"),
      j("looksLike", "SetlistFmLink"),
      j("create", "FileSettingsStore"),
      j("Run", "FrontEnd"),
      j("Artist", "Chooser"),
      j("ArtistChoice", "CancelledError"),
      j("No", "SetlistError"),
      j("RunInput", "Error"),
      j("MissingClient", "IdError"),
      j("StateMis", "matchError"),
      j("Access", "DeniedError"),
      j("Authori", "zationError"),
      j("Invalid", "PortError"),
      j("PortIn", "UseError"),
      j("@inq", "uirer/prompts"),
      j("comm", "ander"),
    ];
    expect(occurrences(["src", "test"], words)).toEqual([]);
  });

  it("AC-9: src/core/ reads no environment, no files and no loopback port, and knows no Latest Setlist or token getter", () => {
    const words = [
      j("process", ".env"),
      j("process", "Env"),
      j("node", ":fs"),
      j("node", ":http"),
      j("node", ":os"),
      j("PLAYSET_", "AUTH_PORT"),
      j("get", "AccessToken"),
      j("Latest ", "Setlist"),
    ];
    expect(occurrences([join("src", "core")], words)).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-10

describe("the real services offer only what the web uses (X1)", () => {
  type Options = Parameters<typeof createRunServices>[0];

  it("AC-10: createRunServices accepts only fetch, sleep, now and a required settings store (type-level)", () => {
    expectTypeOf<keyof Options>().toEqualTypeOf<"fetch" | "sleep" | "now" | "settings">();
    expectTypeOf<Options["settings"]>().not.toEqualTypeOf<undefined>();
    expectTypeOf<undefined extends Options["settings"] ? true : false>().toEqualTypeOf<false>();

    const settings = createMemorySettingsStore();
    const fetch = async () => new Response(null);
    const sleep = async () => {};
    const now = () => T0;
    // The option's name is built from parts (a literal type), so this file never spells it out.
    const callbackReceiverKey = `start${"Callback"}Receiver` as const;
    // Built inside a function that is never called: only the types are checked here.
    const neverCalled = () => {
      // @ts-expect-error — an `env` option is a type error: the core reads no environment
      createRunServices({ fetch, sleep, now, settings, env: {} });
      // @ts-expect-error — a callback receiver is a type error: the core has no loopback login
      createRunServices({ fetch, sleep, now, settings, [callbackReceiverKey]: async () => { throw new Error("x"); } });
      // @ts-expect-error — leaving out the settings store is a type error
      createRunServices({ fetch, sleep, now });
    };
    expect(typeof neverCalled).toBe("function");
  });

  it("AC-10: the service types declare exactly the six services, no login, token getter, duplicate check or Latest Setlist lookup (type-level)", () => {
    expectTypeOf<keyof RunServices>().toEqualTypeOf<SixServices>();
    expectTypeOf<Exclude<keyof SetlistBrowsingServices, SixServices>>().toEqualTypeOf<never>();
    expectTypeOf<Exclude<keyof HostPlaylistServices, SixServices>>().toEqualTypeOf<never>();
    expectTypeOf<keyof ReturnType<typeof createRunServices>>().toEqualTypeOf<SixServices>();
  });

  it("AC-10: the services built by createRunServices have exactly the six members", () => {
    const services = servicesWithoutKey().build() as unknown as Record<string, unknown>;
    expect(Object.keys(services).sort()).toEqual([...SIX_SERVICES]);
    for (const name of SIX_SERVICES) expect(typeof services[name]).toBe("function");
  });

  it("AC-10: building the services with no setlist.fm key sends nothing and throws nothing", () => {
    const t = servicesWithoutKey();
    expect(() => t.build()).not.toThrow();
    expect(t.requests).toEqual([]);
  });

  it("AC-10: with no setlist.fm key, getSetlist, findArtistCandidates and getSetlistPage each reject with the missing-setlist.fm-key error, before any request", async () => {
    const t = servicesWithoutKey();
    const services = t.build();
    const errors = [
      await captureError(services.getSetlist("63a5e2b7")),
      await captureError(services.findArtistCandidates("Arctic Monkeys")),
      await captureError(services.getSetlistPage("ada7a83c-e3e1-40f1-93f9-3e73dbfd2c7c", 1)),
    ];
    for (const err of errors) expect(err).toBeInstanceOf(MissingSetlistFmApiKeyError);
    expect(t.requests).toEqual([]);
  });
});

// ---------------------------------------------------------------- AC-11

const CORE_VALUES = [
  // steps and builders
  "createRunServices",
  "createMemorySettingsStore",
  "createMemorySetlistPlaylistRecords",
  "findArtists",
  "listSetlists",
  "getSetlist",
  "prepareSetlist",
  "previewMatches",
  "findSetlistPlaylist",
  "createOrUpdateSetlistPlaylist",
  "readSetlistId",
  // admin login calls
  "buildAuthorizeUrl",
  "computeCodeChallenge",
  "generateCodeVerifier",
  "generateState",
  "exchangeAuthorizationCode",
  "refreshAccessToken",
  "fetchSpotifyAccount",
  // errors the web maps or catches
  "PlaysetError",
  "HttpError",
  "ArtistNotFoundError",
  "DescriptionTooLongError",
  "MissingSetlistVersionError",
  "NothingToAddError",
  "PartlyCreatedPlaylistError",
  "PartlyUpdatedPlaylistError",
  "RateLimitError",
  "RunCancelledError",
  "SetlistChangedError",
  "SetlistFmRateLimitError",
  "SetlistFmRequestError",
  "SetlistLinkError",
  "SetlistNotFoundError",
  "SpotifyAccountError",
  "SpotifyPlaylistError",
  "SpotifySearchError",
  "TokenError",
  // errors the kept steps can raise
  "InvalidSetlistPageError",
  "MissingSetlistFmApiKeyError",
  "PlaylistRateLimitError",
  "SpotifySearchRateLimitError",
];

describe("the core entry point exports only what the web uses (X1)", () => {
  it("AC-11: src/core/index.ts exports exactly the listed values and no others", () => {
    expect(Object.keys(core).sort()).toEqual([...CORE_VALUES].sort());
  });

  it("AC-11: every exported class whose name ends in \"Error\" is a subclass of PlaysetError", () => {
    const exported = core as unknown as Record<string, unknown>;
    const base = exported.PlaysetError as abstract new (...args: never[]) => unknown;
    const errorNames = Object.keys(exported).filter((name) => name.endsWith("Error") && name !== "PlaysetError");
    expect(errorNames.sort()).toEqual(CORE_VALUES.filter((n) => n.endsWith("Error") && n !== "PlaysetError").sort());
    for (const name of errorNames) {
      const ErrorClass = exported[name] as { prototype: unknown };
      expect(ErrorClass.prototype instanceof base, `${name} extends PlaysetError`).toBe(true);
    }
  });

  it("AC-11: the core exports the listed types (type-level)", () => {
    // Each listed type must be importable from the core entry point; a missing one fails the typecheck.
    type Listed = [
      ArtistCandidate,
      ArtistCandidates,
      CreateOrUpdateResult,
      HostPlaylistServices,
      IncompleteStatus,
      Match,
      MatchOutcome,
      MatchPreview,
      NotAdded,
      Performance,
      PreparedSetlist,
      PrepareSetlistOptions,
      PreviewRow,
      RunServices,
      SetlistBrowsingServices,
      SetlistFmSetlist,
      SetlistPlaylistRecord,
      SetlistPlaylistRecords,
      SetlistSummaryPage,
      Show,
      SpotifyAccount,
      TokenGrant,
    ];
    expectTypeOf<Listed["length"]>().toEqualTypeOf<22>();
  });

  it("AC-11: the core does not export unlisted types such as Miss (type-level)", () => {
    // A Miss is part of a MatchOutcome, but the web never names it, so the entry point keeps it inside.
    // @ts-expect-error — `Miss` is not a type the core entry point exports
    type Unlisted = import("../../src/core/index.js").Miss;
    expectTypeOf<Unlisted>().toBeAny();
  });
});

// ---------------------------------------------------------------- AC-12

describe("settings live only in memory (X1)", () => {
  it("AC-12: the settings module offers the memory settings store and no file adapter or default config directory", () => {
    const names = Object.keys(settingsModule);
    expect(names).toContain("createMemorySettingsStore");
    expect(names.filter((name) => /file|configdir|config_dir|env/i.test(name))).toEqual([]);
    expect(existsSync(at("test", "settings", "file-settings-store.test.ts"))).toBe(false);
  });

  it("AC-12: nothing under src/core/settings/ reads files or the environment", () => {
    const words = [j("node", ":fs"), j("node", ":os"), j("process", ".env"), j("home", "dir"), j(".con", "fig/playset")];
    expect(occurrences([join("src", "core", "settings")], words)).toEqual([]);
  });
});
