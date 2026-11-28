// Typed errors for the Spotify login. Messages and hints never contain tokens, codes or verifiers, since
// they are shown on screen and may end up in a bug report.
import { PlaysetError } from "../http/index.js";

export class TokenError extends PlaysetError {
  /** Spotify's `error` code from the token endpoint, when it sent one. */
  readonly spotifyError: string | undefined;
  constructor(message: string, spotifyError?: string, options: { cause?: unknown } = {}) {
    super(message, options);
    this.spotifyError = spotifyError;
  }
}

export class RateLimitError extends PlaysetError {
  constructor(attempts: number, options: { cause?: unknown } = {}) {
    super(`Spotify kept rate-limiting the token request (${attempts} attempts). Please try again later.`, options);
  }
}

/** Asking Spotify who logged in (`/me`) failed. */
export class SpotifyAccountError extends PlaysetError {
  /** Spotify's HTTP status; absent when Spotify couldn't be reached or sent no account id. */
  readonly status?: number;
  constructor(message: string, options: { status?: number | undefined; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    if (options.status !== undefined) this.status = options.status;
  }
}
