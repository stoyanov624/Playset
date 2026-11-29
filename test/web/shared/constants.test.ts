// The contract's constants: route paths, error codes, preview event names, limits and the
// admin status config labels (examples X1).
import { describe, expect, it } from "vitest";
import {
  ARTIST_SUGGESTION_SOURCES,
  CONFIG_ITEMS,
  ERROR_CODES,
  LIMITS,
  PREVIEW_EVENTS,
  ROUTES,
} from "../../../src/web/shared/index.js";

describe("route paths", () => {
  it("AC-1: artistSuggestions is /api/artist-suggestions, the 10 earlier routes keep their paths, and there are exactly 11 keys", () => {
    expect(ROUTES).toEqual({
      artists: "/api/artists",
      artistSetlists: "/api/artists/:mbid/setlists",
      setlistLinks: "/api/setlist-links",
      setlist: "/api/setlists/:id",
      setlistPreview: "/api/setlists/:id/preview",
      setlistPlaylist: "/api/setlists/:id/playlist",
      adminLogin: "/admin/login",
      adminCallback: "/admin/callback",
      adminStatus: "/api/admin/status",
      adminLogout: "/api/admin/logout",
      artistSuggestions: "/api/artist-suggestions",
    });
    expect(Object.keys(ROUTES)).toHaveLength(11);
  });
});

describe("error codes, preview event names, limits and config labels", () => {
  it("AC-2: the error codes are still exactly the 8 codes, in order (no new code for Artist suggestions)", () => {
    expect([...ERROR_CODES]).toEqual([
      "INVALID_INPUT",
      "NOT_FOUND",
      "RATE_LIMITED",
      "UPSTREAM_UNAVAILABLE",
      "PLAYLISTS_UNAVAILABLE",
      "SETLIST_CHANGED",
      "NOT_ADMIN",
      "INTERNAL",
    ]);
  });

  it("AC-2: the preview event names are progress, preview and error", () => {
    expect(PREVIEW_EVENTS).toEqual({ progress: "progress", preview: "preview", error: "error" });
  });

  it("AC-2: the limits are 200, 2048, 64, 1000, 1, 10 and 30, plus the Artist suggestion minimum 2, most 8 and debounce 300 ms", () => {
    expect(LIMITS).toEqual({
      artistNameMaxLength: 200,
      setlistLinkMaxLength: 2048,
      versionIdMaxLength: 64,
      pageMax: 1000,
      pageDefault: 1,
      topArtistsMax: 10,
      usageDays: 30,
      artistSuggestionMinLength: 2,
      artistSuggestionsMax: 8,
      artistSuggestionDebounceMs: 300,
    });
  });

  it("AC-4: the config items are the five human-readable labels, in order, ending with MusicBrainz contact, and no env name", () => {
    expect([...CONFIG_ITEMS]).toEqual([
      "setlist.fm API key",
      "Spotify client id",
      "Host Account id",
      "Cookie secret",
      "MusicBrainz contact",
    ]);
    for (const envName of ["SETLISTFM_API_KEY", "SPOTIFY_CLIENT_ID", "PLAYSET_HOST_SPOTIFY_ID", "PLAYSET_MUSICBRAINZ_CONTACT"]) {
      expect(CONFIG_ITEMS).not.toContain(envName);
    }
  });
});

describe("Artist suggestion sources", () => {
  it("AC-3: the sources are exactly setlistfm then musicbrainz", () => {
    expect([...ARTIST_SUGGESTION_SOURCES]).toEqual(["setlistfm", "musicbrainz"]);
    expect(ARTIST_SUGGESTION_SOURCES).toHaveLength(2);
  });
});
