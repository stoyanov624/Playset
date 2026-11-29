// The web server's settings, read once from an env object at startup and passed down; nothing else
// reads the environment. A bad config stops startup with every problem named, never a value.
import { readFileSync } from "node:fs";
import { z } from "zod";
import type { createRunServices } from "../../core/index.js";
import type { Logger } from "./logging.js";

/** The server listens on the loopback address only; the Host login's redirect URI uses it too. */
export const LISTEN_HOST = "127.0.0.1";

export interface WebConfig {
  setlistFmApiKey: string;
  spotifyClientId: string;
  /** The Spotify user id of the Host Account. */
  hostSpotifyId: string;
  cookieSecret: string;
  port: number;
  /** Where the SQLite file lives. */
  dataFile: string;
  /** Previews that start a run, per Visitor address per hour. */
  previewLimit: number;
  /** Admitted creates and updates, per Visitor address per hour. */
  createLimit: number;
  /** Setlist Playlists made (created or updated) per UTC day, by everyone. */
  dailyLimit: number;
  /** Whether the Visitor address is the one the nearest proxy put last in X-Forwarded-For. */
  trustProxy: boolean;
  /** Artist suggestions requests, per Visitor address per hour. */
  suggestLimit: number;
  /**
   * The operator's email address or https:// link, sent to MusicBrainz in the User-Agent. Absent when not
   * set, and then the MusicBrainz typo fallback is off.
   */
  musicBrainzContact?: string;
}

/** The config can't be used; the message lists every problem, one sentence each. */
export class WebConfigError extends Error {
  constructor(problems: readonly string[]) {
    super(`Playset can't start: ${problems.join(" ")}`);
    this.name = "WebConfigError";
  }
}

type Env = Readonly<Record<string, string | undefined>>;

const required = (envName: string) => z.string().min(1, `Missing ${envName}.`);

const wholeNumber = (envName: string, max?: number) => {
  const rule = max === undefined ? "a whole number of 1 or more" : `a whole number from 1 to ${max}`;
  const message = `${envName} must be ${rule}.`;
  const bounded = z.int(message).min(1, message);
  return z
    .string()
    .regex(/^[0-9]+$/, message)
    .transform(Number)
    .pipe(max === undefined ? bounded : bounded.max(max, message));
};

/** The contact sits inside "( … )" in MusicBrainz's User-Agent, so it must stay one short, plain word. */
const MUSICBRAINZ_CONTACT_MAX_LENGTH = 200;

/**
 * An email address: one "@", something before it, and a domain with an inner dot. A ":" or "/" means a
 * link (such as "mailto:"), not an address, so the operator gets one clear form.
 */
function isEmailAddress(value: string): boolean {
  const parts = value.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts as [string, string];
  if (local === "" || /[:/]/.test(value)) return false;
  return domain.includes(".") && !domain.startsWith(".") && !domain.endsWith(".");
}

/**
 * An https link with a host as written: a URL parser reads "https:///path" as host "path", so the text
 * right after "https://" is checked as well.
 */
function isHttpsLink(value: string): boolean {
  if (!value.startsWith("https://")) return false;
  const writtenHost = value.slice("https://".length).split(/[/?#]/, 1)[0];
  if (writtenHost === undefined || writtenHost === "") return false;
  try {
    return new URL(value).hostname !== "";
  } catch {
    return false;
  }
}

const musicBrainzContact = z
  .string()
  .refine(
    (value) =>
      value.length <= MUSICBRAINZ_CONTACT_MAX_LENGTH &&
      !/[\s()]/.test(value) &&
      (isEmailAddress(value) || isHttpsLink(value)),
    "PLAYSET_MUSICBRAINZ_CONTACT must be an email address or an https:// link.",
  );

/**
 * One entry per setting, in the order problems are reported. `fallback` is the default of an optional
 * setting, used when its value is missing, empty or whitespace only; an `optional` setting without one is
 * left out of the config then.
 */
const SETTINGS = [
  { key: "setlistFmApiKey", envName: "SETLISTFM_API_KEY", schema: required("SETLISTFM_API_KEY") },
  { key: "spotifyClientId", envName: "SPOTIFY_CLIENT_ID", schema: required("SPOTIFY_CLIENT_ID") },
  { key: "hostSpotifyId", envName: "PLAYSET_HOST_SPOTIFY_ID", schema: required("PLAYSET_HOST_SPOTIFY_ID") },
  {
    key: "cookieSecret",
    envName: "PLAYSET_COOKIE_SECRET",
    schema: required("PLAYSET_COOKIE_SECRET").min(32, "PLAYSET_COOKIE_SECRET must be at least 32 characters."),
  },
  { key: "port", envName: "PLAYSET_WEB_PORT", schema: wholeNumber("PLAYSET_WEB_PORT", 65535), fallback: "3000" },
  { key: "dataFile", envName: "PLAYSET_WEB_DATA", schema: z.string(), fallback: "./data/playset.db" },
  { key: "previewLimit", envName: "PLAYSET_PREVIEW_LIMIT", schema: wholeNumber("PLAYSET_PREVIEW_LIMIT"), fallback: "30" },
  { key: "createLimit", envName: "PLAYSET_CREATE_LIMIT", schema: wholeNumber("PLAYSET_CREATE_LIMIT"), fallback: "10" },
  { key: "dailyLimit", envName: "PLAYSET_DAILY_LIMIT", schema: wholeNumber("PLAYSET_DAILY_LIMIT"), fallback: "200" },
  {
    key: "trustProxy",
    envName: "PLAYSET_TRUST_PROXY",
    schema: z.enum(["0", "1"], "PLAYSET_TRUST_PROXY must be 0 or 1.").transform((value) => value === "1"),
    fallback: "0",
  },
  { key: "suggestLimit", envName: "PLAYSET_SUGGEST_LIMIT", schema: wholeNumber("PLAYSET_SUGGEST_LIMIT"), fallback: "300" },
  { key: "musicBrainzContact", envName: "PLAYSET_MUSICBRAINZ_CONTACT", schema: musicBrainzContact, optional: true },
] as const satisfies ReadonlyArray<{
  key: keyof WebConfig;
  envName: string;
  schema: z.ZodType<unknown, string>;
  fallback?: string;
  optional?: true;
}>;

/** Reads and checks the config. @throws WebConfigError naming every problem in the settings' order. */
export function readWebConfig(env: Env): WebConfig {
  const values: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const setting of SETTINGS) {
    const trimmed = (env[setting.envName] ?? "").trim();
    if (trimmed === "" && "optional" in setting) continue;
    const raw = trimmed === "" && "fallback" in setting ? setting.fallback : trimmed;
    const result = setting.schema.safeParse(raw);
    if (result.success) values[setting.key] = result.data;
    else problems.push(result.error.issues[0]!.message);
  }
  if (problems.length > 0) throw new WebConfigError(problems);
  return values as unknown as WebConfig;
}

/** The MusicBrainz settings of the core's services. */
type MusicBrainzOptions = NonNullable<Parameters<typeof createRunServices>[0]["musicBrainz"]>;

/**
 * Playset's own version, which MusicBrainz asks to see in the User-Agent next to the contact. Read only
 * when the fallback is on, so importing the config never touches the file system.
 */
function appVersion(): string {
  const packageFile = new URL("../../../package.json", import.meta.url);
  return (JSON.parse(readFileSync(packageFile, "utf8")) as { version: string }).version;
}

/**
 * The core's MusicBrainz settings, or undefined when no contact is set: then the typo fallback stays off,
 * and the operator is told so, since Search and suggestions quietly find fewer Artists without it.
 */
export function musicBrainzOptions(config: WebConfig, logger: Logger): MusicBrainzOptions | undefined {
  const contact = config.musicBrainzContact;
  if (contact === undefined) {
    logger.info("The MusicBrainz fallback is off: PLAYSET_MUSICBRAINZ_CONTACT is not set.");
    return undefined;
  }
  return { contact, appVersion: appVersion() };
}
