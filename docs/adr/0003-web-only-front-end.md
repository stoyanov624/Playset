# The web app is the only front-end

The CLI's prompts and flags confused users, and the web app now covers the whole flow (search an Artist, pick a Setlist, preview, create or update the Setlist Playlist). Keeping the CLI meant keeping CLI-only rules alive in core — Tape questions, the newest-complete-Setlist offer, the duplicate-name warning, the loopback Spotify login, file and environment settings, the Latest Setlist search — and keeping `runPlayset` working on every core change. We delete the CLI and the core code only it uses rather than keep two front-ends in step.

## Consequences

- Per-user Spotify login and private playlists are gone: every Setlist Playlist is public in the Host Account (ADR 0002).
- Core may assume the web's choices: Tapes are always left out, there is no Latest Setlist, settings live only in memory and are passed in by the server.
- ADR 0001's "`runPlayset` is rebuilt on the steps" and ADR 0002's "The CLI keeps per-user login and private playlists" are superseded.
- Rules the web relies on that were tested only through the CLI (Artist-name normalisation, medley and "+" preview rows) are tested through the steps instead.

## Considered Options

- **Keep the CLI as a thin client of the web API**: rejected — nobody uses it, and it is still a second front-end to keep working.
