import { PlaysetError } from "../http/index.js";

/** No setlist.fm API key in the settings store. */
export class MissingSetlistFmApiKeyError extends PlaysetError {
  /** User-facing hint: where to get a key and where to put it. */
  declare readonly hint: string;

  constructor() {
    super("No setlist.fm API key found.", {
      hint:
        "Get a setlist.fm API key at https://www.setlist.fm/settings/api, then either set the " +
        'SETLISTFM_API_KEY environment variable or add "setlistfmApiKey" to your Playset settings.',
    });
  }
}

/** setlist.fm kept answering HTTP 429 after all retries. */
export class SetlistFmRateLimitError extends PlaysetError {
  constructor(attempts: number, options: { cause?: unknown } = {}) {
    super(
      `setlist.fm is rate limiting requests (HTTP 429 after ${attempts} attempts). Try again in a moment.`,
      options,
    );
  }
}

/** setlist.fm answered with an unexpected status, or the request failed on the network. */
export class SetlistFmRequestError extends PlaysetError {
  /** HTTP status; undefined on a network error. */
  readonly status?: number;

  constructor(path: string, status?: number, options: { cause?: unknown } = {}) {
    super(
      status === undefined
        ? `Request to setlist.fm (${path}) failed: network error.`
        : `Request to setlist.fm (${path}) failed with HTTP ${status}.`,
      options,
    );
    if (status !== undefined) this.status = status;
  }
}

/** No Setlist with the given setlist.fm id. */
export class SetlistNotFoundError extends PlaysetError {
  constructor(readonly setlistId: string) {
    super(`No setlist.fm Setlist with id "${setlistId}".`);
  }
}

/** setlist.fm knows no Artist by the typed name. */
export class ArtistNotFoundError extends PlaysetError {
  constructor(readonly artistName: string) {
    super(`No Artist named "${artistName}" found on setlist.fm.`);
  }
}
