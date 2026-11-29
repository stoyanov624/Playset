// The real RunServices: the setlist.fm client (Artist search, Setlist pages, one Setlist), the Match search,
// and creating and updating a Setlist Playlist, wired from injected fetch / sleep / clock / settings for any
// front-end.
import { defaultSleep, type FetchLike, type Sleep } from "../http/index.js";
import { createSpotifyTrackSearch, matchPerformance } from "../matching/index.js";
import { createMusicBrainzClient, type MusicBrainzConfig } from "../musicbrainz/index.js";
import type { SettingsStore } from "../settings/index.js";
import { createSetlistPlaylist, updateSetlistPlaylist } from "../setlist-playlist/index.js";
import { createSetlistFmClient } from "../setlistfm/index.js";
import type { RunServices } from "./types.js";

export interface RunServicesDeps {
  /** Defaults to the global `fetch`. */
  fetch?: FetchLike;
  /** Defaults to a `setTimeout`-based wait. */
  sleep?: Sleep;
  /** Defaults to `Date.now`. */
  now?: () => number;
  /** Where the setlist.fm API key lives. */
  settings: SettingsStore;
  /** Turns on MusicBrainz as the typo fallback for Artist names; a blank contact or app version leaves it off. */
  musicBrainz?: MusicBrainzConfig | undefined;
}

/**
 * Build once per process: every caller then shares setlist.fm's request spacing. The API key is read on
 * each setlist.fm call, so a missing key is reported only when setlist.fm is needed, before any request.
 * MusicBrainz has its own spacing and hold-back, shared by every caller of these services.
 */
export function createRunServices(deps: RunServicesDeps): RunServices {
  const fetch = deps.fetch ?? globalThis.fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const setlistFm = createSetlistFmClient({ fetch, sleep, now, settings: deps.settings });
  const services: RunServices = {
    getSetlist: (setlistId) => setlistFm.getSetlist(setlistId),
    findArtistCandidates: (name) => setlistFm.findArtistCandidates(name),
    getSetlistPage: (mbid, page) => setlistFm.getSetlistPage(mbid, page),
    findMatch: (performance, accessToken) =>
      matchPerformance(performance, createSpotifyTrackSearch({ accessToken, fetch, sleep })),
    createSetlistPlaylist: (show, matches, options) =>
      createSetlistPlaylist(show, matches, { ...options, fetch, sleep }),
    updateSetlistPlaylist: (playlist, show, matches, options) =>
      updateSetlistPlaylist(playlist, show, matches, { ...options, fetch, sleep }),
  };
  const { musicBrainz } = deps;
  if (!isConfigured(musicBrainz)) return services;
  const client = createMusicBrainzClient(musicBrainz, { fetch, sleep, now });
  return { ...services, searchMusicBrainzArtists: (name, options) => client.searchArtists(name, options) };
}

/** A blank contact would send MusicBrainz an anonymous-looking User-Agent, so it counts as no config. */
function isConfigured(config: MusicBrainzConfig | undefined): config is MusicBrainzConfig {
  return config !== undefined && config.contact.trim() !== "" && config.appVersion.trim() !== "";
}
