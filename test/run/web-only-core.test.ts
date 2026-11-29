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
  type ArtistSuggestion,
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
  type SuggestArtistsResult,
  type TokenGrant,
} from "../../src/core/index.js";
import * as settingsModule from "../../src/core/settings/index.js";
import { MissingSetlistFmApiKeyError } from "../../src/core/setlistfm";

const THIS_FILE = fileURLToPath(import.meta.url);
const ROOT = join(dirname(THIS_FILE), "..", "..");
const at = (...parts: string[]) => join(ROOT, ...parts);

/** Every file under `dir` (recursively), as absolute paths. A missing folder is an error, never "no files". */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) throw new Error(`expected folder or file to exist: ${dir}`);
  if (!statSync(dir).isDirectory()) return [dir];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else out.push(path);
  }
  return out;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * "file: word" for every file under `paths` (folders or files) whose text contains one of `words`; this
 * file is skipped. With `wholeWord`, a word only counts when no identifier letter touches either end, so
 * a longer name that merely contains it is not reported.
 */
function occurrences(paths: string[], words: string[], { wholeWord = false } = {}): string[] {
  const patterns = words.map((word) => ({
    word,
    pattern: new RegExp(
      wholeWord ? `(?<![A-Za-z0-9_$])${escapeRegExp(word)}(?![A-Za-z0-9_$])` : escapeRegExp(word),
    ),
  }));
  const found: string[] = [];
  for (const path of paths) {
    for (const file of filesUnder(at(path))) {
      if (file === THIS_FILE) continue;
      const text = readFileSync(file, "utf8");
      for (const { word, pattern } of patterns) {
        if (pattern.test(text)) found.push(`${relative(ROOT, file).split(sep).join("/")}: ${word}`);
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
/** The optional seventh member: the MusicBrainz Artist search, present only when MusicBrainz is configured. */
type MusicBrainzService = "searchMusicBrainzArtists";
type SevenServices = SixServices | MusicBrainzService;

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
    // nor anywhere in the installed tree: no package entry for either, at any depth
    const installed = Object.keys(lock.packages);
    expect(installed).toContain("node_modules/tsx");
    for (const name of removed) {
      expect(installed.filter((key) => key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`))).toEqual([]);
    }
  });

  it("AC-8: no build config or package script produces the CLI bundle; the only build output is the web client in dist/web", async () => {
    const clientConfig = (await import("../../vite.client.config")).default as { build?: { outDir?: string; lib?: unknown } };
    expect(clientConfig.build?.outDir).toBe("../../../dist/web");
    expect(clientConfig.build && "lib" in clientConfig.build).toBe(false);
    const cliBundle = [j("cli", ".js"), j("dist/", "cli")];
    // positive control: the grep reads these files (the client config names its own output)
    expect(occurrences(["vite.client.config.ts"], ["dist/web"])).toEqual(["vite.client.config.ts: dist/web"]);
    expect(occurrences(["package.json", "vite.config.ts", "vite.client.config.ts"], cliBundle)).toEqual([]);
  });

  it("AC-8: vite.config.ts has no build block, and its test block keeps the node and client projects as they were", async () => {
    const config = (await import("../../vite.config")).default as { build?: unknown; test: Record<string, unknown> };
    expect("build" in config).toBe(false);
    expect(config.test).toMatchObject({ globals: true, passWithNoTests: true });
    const projects = config.test.projects as Array<{ extends: boolean; test: Record<string, unknown> }>;
    expect(projects.map((project) => project.test.name)).toEqual(["node", "client"]);
    expect(projects[0]).toMatchObject({
      extends: true,
      test: {
        name: "node",
        include: ["src/**/*.test.ts", "test/**/*.test.ts"],
        exclude: ["test/web/client/**"],
        environment: "node",
      },
    });
    expect(projects[1]).toMatchObject({
      extends: true,
      test: {
        name: "client",
        include: ["test/web/client/**/*.test.{ts,tsx}"],
        environment: "jsdom",
        setupFiles: ["test/web/client/setup.ts"],
      },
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
    expect(occurrences(["src", "test"], words, { wholeWord: true })).toEqual([]);
  });

  it("AC-9: the repository greps read real files (positive control: kept names are found where they live)", () => {
    expect(filesUnder(at("src")).length).toBeGreaterThan(50);
    expect(filesUnder(at("test")).length).toBeGreaterThan(50);
    expect(filesUnder(at("src", "core", "settings")).length).toBeGreaterThan(0);
    expect(occurrences(["src", "test"], ["createRunServices"], { wholeWord: true })).toContain(
      "src/core/index.ts: createRunServices",
    );
    expect(occurrences([join("src", "core")], ["createRunServices"])).toContain("src/core/index.ts: createRunServices");
    expect(occurrences([join("src", "core", "settings")], ["createMemorySettingsStore"])).toContain(
      "src/core/settings/index.ts: createMemorySettingsStore",
    );
    // whole words only: a longer name that contains a forbidden one is not reported, the name itself is
    expect(occurrences([join("src", "core")], [j("Playset", "Err")], { wholeWord: true })).toEqual([]);
    expect(occurrences([join("src", "core")], [j("Playset", "Error")], { wholeWord: true })).toContain(
      "src/core/index.ts: PlaysetError",
    );
  });

  it("AC-9: a missing folder fails the grep instead of passing it", () => {
    expect(() => occurrences([j("src", "/no-such-folder")], ["x"])).toThrow("expected folder or file to exist");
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

  it("AC-10: createRunServices accepts only fetch, sleep, now, a required settings store and an optional MusicBrainz config (type-level)", () => {
    expectTypeOf<keyof Options>().toEqualTypeOf<"fetch" | "sleep" | "now" | "settings" | "musicBrainz">();
    expectTypeOf<undefined extends Options["musicBrainz"] ? true : false>().toEqualTypeOf<true>();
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
      // The same call with only the four options compiles, so each error below has its one named cause.
      createRunServices({ fetch, sleep, now, settings });
      // @ts-expect-error — an `env` option is a type error: the core reads no environment
      createRunServices({ fetch, sleep, now, settings, env: {} });
      // @ts-expect-error — a callback receiver is a type error: the core has no loopback login
      createRunServices({ fetch, sleep, now, settings, [callbackReceiverKey]: async () => { throw new Error("x"); } });
      // @ts-expect-error — leaving out the settings store is a type error
      createRunServices({ fetch, sleep, now });
    };
    expect(typeof neverCalled).toBe("function");
    // At runtime the four options are enough to build the services.
    expect(Object.keys(createRunServices({ fetch, sleep, now, settings })).sort()).toEqual([...SIX_SERVICES]);
  });

  it("AC-10: the service types declare exactly the six services plus the optional MusicBrainz Artist search, no login, token getter, duplicate check or Latest Setlist lookup (type-level)", () => {
    expectTypeOf<keyof RunServices>().toEqualTypeOf<SevenServices>();
    expectTypeOf<undefined extends RunServices[MusicBrainzService] ? true : false>().toEqualTypeOf<true>();
    expectTypeOf<Exclude<keyof SetlistBrowsingServices, SevenServices>>().toEqualTypeOf<never>();
    expectTypeOf<Exclude<keyof HostPlaylistServices, SevenServices>>().toEqualTypeOf<never>();
    type Built = ReturnType<typeof createRunServices>;
    expectTypeOf<keyof Built>().toEqualTypeOf<SevenServices>();
    expectTypeOf<undefined extends Built[MusicBrainzService] ? true : false>().toEqualTypeOf<true>();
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
  "suggestArtists",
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

const CORE_TYPES = [
  "ArtistCandidate",
  "ArtistCandidates",
  "ArtistSuggestion",
  "SuggestArtistsResult",
  "CreateOrUpdateResult",
  "HostPlaylistServices",
  "IncompleteStatus",
  "Match",
  "MatchOutcome",
  "MatchPreview",
  "NotAdded",
  "Performance",
  "PreparedSetlist",
  "PrepareSetlistOptions",
  "PreviewRow",
  "RunServices",
  "SetlistBrowsingServices",
  "SetlistFmSetlist",
  "SetlistPlaylistRecord",
  "SetlistPlaylistRecords",
  "SetlistSummaryPage",
  "Show",
  "SpotifyAccount",
  "TokenGrant",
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
    // Each listed type must be importable from the core entry point; a missing one fails the typecheck
    // (npm run typecheck). The runtime check of the same list is the next test.
    expectTypeOf<ArtistCandidate>().toHaveProperty("mbid");
    expectTypeOf<ArtistCandidates>().toHaveProperty("candidates");
    expectTypeOf<Performance>().toHaveProperty("title");
    expectTypeOf<PreviewRow>().toHaveProperty("outcome");
    expectTypeOf<MatchPreview>().toHaveProperty("rows");
    expectTypeOf<PreparedSetlist>().toHaveProperty("keptPerformances");
    expectTypeOf<keyof RunServices>().toEqualTypeOf<SevenServices>();
    expectTypeOf<ArtistSuggestion>().toHaveProperty("source");
    expectTypeOf<SuggestArtistsResult>().toHaveProperty("fallback");
    type Listed = [
      CreateOrUpdateResult,
      HostPlaylistServices,
      IncompleteStatus,
      Match,
      MatchOutcome,
      NotAdded,
      PrepareSetlistOptions,
      SetlistBrowsingServices,
      SetlistFmSetlist,
      SetlistPlaylistRecord,
      SetlistPlaylistRecords,
      SetlistSummaryPage,
      Show,
      SpotifyAccount,
      TokenGrant,
    ];
    expectTypeOf<Listed>().not.toBeAny();
  });

  it("AC-11: src/core/index.ts exports exactly the listed types and no others (Miss is not one of them)", () => {
    // Types vanish at runtime, so the entry point's export statements are read as text.
    const source = readFileSync(at("src", "core", "index.ts"), "utf8");
    const typeNames: string[] = [];
    const valueNames: string[] = [];
    for (const [, typeOnly, body] of source.matchAll(/export\s+(type\s+)?\{([^}]*)\}/g)) {
      for (const raw of body!.split(",")) {
        const entry = raw.trim();
        if (entry === "") continue;
        const isType = typeOnly !== undefined || entry.startsWith("type ");
        const name = entry.replace(/^type\s+/, "").split(/\s+as\s+/).pop()!.trim();
        (isType ? typeNames : valueNames).push(name);
      }
    }
    // no other export form (export *, export const, export function, export class) is used
    expect(source.match(/^export\s+(?!\{|type\s+\{)/gm)).toBeNull();
    expect(valueNames.sort()).toEqual([...CORE_VALUES].sort());
    expect(typeNames.sort()).toEqual([...CORE_TYPES].sort());
    expect(typeNames).not.toContain("Miss");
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
