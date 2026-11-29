# PRD 0020 — Remove the CLI; the web app is the only front-end

Status: Implemented
Slice: 20
Depends on: none
Module: src/cli (deleted); src/core/{run,setlistfm,spotify-auth,settings,setlist-playlist,setlist-link} and their `test/` folders; the two `createRunServices` call sites (`src/web/server/main.ts`, `test/web/server/fixtures/harness.ts`) and the comment in `src/web/server/catalogue.ts`

## Problem

Playset carries two front-ends, but only the web app is used. The `playset` CLI keeps CLI-only rules alive in core: **Tape** questions, the newest-complete-**Setlist** offer for an **Incomplete Setlist**, the duplicate-name warning, the loopback Spotify login, the settings file and environment reading, and the **Latest Setlist** search. Each has its own tests, and every core change has to keep the whole CLI run working.

Some rules the web app relies on are tested **only** through CLI paths:

- the **Artist**-name rule ("&", "+" and "and" are the same word, other punctuation is kept, auto-pick only on exactly one exact normalised match), tested through the chooser-based Artist lookup;
- medley rows in the preview and in the not-added list, and "+" titles that are never split, tested through the whole CLI run.

Deleting the CLI carelessly would silently drop their coverage.

## Goal

The `playset` CLI, and every piece of core that only the CLI uses, are gone. Every rule the web app uses is still tested, now through the stateless steps the web calls. The web app behaves exactly as before.

## Non-goals

- **No change to web behaviour.** No route, status code, body, error code, header, limit, page or wording of the web app changes. The web contract (`src/web/shared/`) is untouched.
- **No settings refactor.** The `SettingsStore` seam stays, with only its memory adapter. The web keeps passing the setlist.fm key through it.
- **No rewrite of the keep-Tape decision.** The prepare step keeps taking a keep-Tape decision; the web keeps leaving every Tape out. Simplifying core to "Tapes are always left out" is later work.
- **No new wording for the missing-setlist.fm-key error** (see Decisions, D1).
- **No change to matching, Performances, Unknown Songs or Incomplete Setlist detection.** The `matching` and `performances` modules and their tests are untouched.
- **No rewrite of historical PRDs, briefs or PLAN rows.** They stay as history; what this PRD supersedes is listed below and in the PR.
- **No CLI replacement** (no thin client of the web API, no script that creates playlists from a terminal).
- **No new glossary term.**

## User stories

- As the person who runs Playset, I want one front-end to keep working, so that every change to core is checked against the web app only.
- As a maintainer, I want every rule the web app relies on to keep a test after the CLI is gone, so that removing the CLI can't quietly break the web app.
- As a Visitor, I want the web app to behave exactly as before, so that nothing I use changes.

## Acceptance criteria

Words from earlier PRDs keep their meanings: "exact match" (PRD 0005 AC-12), "medley name", "medley marker", "part", "snippet" (PRD 0008), "filtered query", "plain-text retry" (PRD 0003), "kept Performances", "not-added list", "preview row" (PRD 0012). "The steps" are the stateless steps of the run the web calls: find Artists, list Setlists, get a Setlist, prepare a Setlist, preview Matches, find and create-or-update the Setlist Playlist (PRD 0012, PRD 0014). "The real services" are the services the core builds for a front-end (`createRunServices`) over an injected fetch, sleep and clock.

### Rules ported from CLI-only tests (written and green before anything is deleted)

- **AC-1** — *Artist-name normalisation, through the find-Artists step.* Given setlist.fm answers an Artist search with a result named B, when the find-Artists step runs for the typed name A, then B is an exact match for A (and is the auto-pick when it is the only exact match) exactly when A and B are equal after: letter case folded; accents removed; each "&" and "+" read as the word "and"; leading and trailing whitespace removed and every run of whitespace (spaces, tabs) collapsed to one space. Nothing else is changed: `.`, `'`, `!`, `/` and a leading "The" are kept. The result is the same with A and B swapped.
- **AC-2** — *Auto-pick only on exactly one exact normalised match, through the find-Artists step.* Given search results, when the find-Artists step runs, then `autoPick` is a candidate exactly when one result is an exact match (AC-1) for the typed name, even if it is not the first result and other results have similar names. The picked candidate keeps its name, mbid and disambiguation. Given two or more exact matches, no exact match, or a single result that is not an exact match, there is no `autoPick`, and the candidate list is the same first-10 list in setlist.fm's order.
- **AC-3** — *The Artist search follows setlist.fm's client rules, through the real services.* Given the real services with a setlist.fm key in the memory settings store, when the find-Artists step runs:
  - exactly one `GET https://api.setlist.fm/rest/1.0/search/artists` is sent, with `x-api-key: <key>`, `Accept: application/json` and `Accept-Language: en`, and the query keys `artistName`, `sort=relevance` and `p=1` only. Only the first page is used, even when `total` says there are more;
  - an Artist search followed by two Setlist pages on the same real services start at least 500 ms apart on the injected clock, waiting only through the injected sleep;
  - an HTTP 429 answer is retried after its `Retry-After`; a retry that succeeds gives the same result as a first answer would;
  - HTTP 500 raises the setlist.fm request error naming 500, with no retry;
  - with no setlist.fm key in the settings store, the missing-setlist.fm-key error is raised and no request is sent;
  - the text (message, hint, cause) of every error raised here (Artist not found, rate limit, request error, missing key) never contains the setlist.fm key.
- **AC-4** — *Medley rows in the preview, through the prepare and preview steps.* Given a Setlist with medleys and a keep-Tape decision, when it is prepared and its Matches are previewed, then each preview row carries its Performance's medley name, or none. A part of a " / " medley carries the full medley name; an info-only medley carries its own title; a song that is not a medley (including one with "/" or "+" without spaces) carries none. Each part is its own row, its own Match search and its own progress step, numbered in played order. Matches and Misses are counted per part.
- **AC-5** — *Medleys never in the not-added list, through the prepare step.* Given a Setlist with medleys, snippets and Tapes, when it is prepared, then the not-added list holds only snippets and left-out Tapes (and Unknown Songs), in played order, and never a medley. A left-out Tape part of a medley is listed on its own under its part title. A snippet whose name contains " / " is listed once under its raw name. Given a Setlist whose only special songs are a "+" song and an info-only medley, the not-added list is empty.
- **AC-6** — *"+" titles are never split, through the prepare and preview steps.* Given a Setlist with songs whose names contain "+" but not " / ", when it is prepared and previewed, then each such song is exactly one Performance with its full title, "+" included:
  - a "+" Tape is put to the keep-Tape decision once, under its full title; left out, it is listed once in the not-added list under its full title and is never searched (neither whole nor in pieces);
  - a "+" song's row shows its full title and no medley name; a "+" song whose info says "medley" carries its own title as medley name; a " / " medley with a "+" part is split only at " / ", and the "+" part keeps its "+";
  - every count (kept Performances, Match searches, progress steps, Matches, Misses) counts a "+" song once.
- **AC-7** — *The extra "&" search for a "+" title, through the preview step on the real services.* Given a kept Performance whose title contains "+", when its Matches are previewed through the real services and the filtered query and the plain-text retry for the Artist give no verifying track, then exactly one more search is sent for the Artist: the filtered query with every "+" in the title replaced by "&". A verifying track from it is the row's Match. Given a title without "+" (for example "Love/Hate"), no "&" search is sent, and at most two searches are sent for the Artist.

### What is removed

- **AC-8** — *No CLI.* Given the repository after this Slice, then:
  - `src/cli/` and `test/cli/` do not exist;
  - `package.json` has no `bin` entry, no `dev` script, and neither `commander` nor `@inquirer/prompts` among its dependencies (lockfile regenerated); `tsx` stays;
  - `npm run build` builds only the web client into `dist/web`, and produces no `dist/cli.js`;
  - `vite.config.ts` has no `build` block; its `test` block is unchanged.
- **AC-9** — *No CLI-only core code is left.* Given `src/` and `test/`, when they are searched, then none of these appear anywhere: `src/cli`, `runPlayset`, `findLatestSetlist` (including `findLatestSetlistByArtistName`), `startCallbackReceiver`, `startLoopbackReceiver`, `findPlaylistsNamed`, `looksLikeSetlistFmLink`, `createFileSettingsStore`, `RunFrontEnd`, `ArtistChooser`, `ArtistChoiceCancelledError`, `NoSetlistError`, `RunInputError`, `MissingClientIdError`, `StateMismatchError`, `AccessDeniedError`, `AuthorizationError`, `InvalidPortError`, `PortInUseError`, `@inquirer/prompts`, `commander`. Given `src/core/`, then additionally none of these appear: `process.env`, `processEnv`, `node:fs`, `node:http`, `node:os`, `PLAYSET_AUTH_PORT`, `getAccessToken`, `Latest Setlist`. (The web server's own Host token source keeps its `getAccessToken`; it is not core.)
- **AC-10** — *The real services offer only what the web uses.* Given `createRunServices`, then:
  - it accepts only `fetch`, `sleep`, `now` and a settings store, and the settings store is required; passing `env` or `startCallbackReceiver`, or leaving out the settings store, is a type error (checked by a type-level test);
  - the services it returns offer exactly six members: `getSetlist`, `findArtistCandidates`, `getSetlistPage`, `findMatch`, `createSetlistPlaylist`, `updateSetlistPlaylist`. The service types (`RunServices`, and the browsing and Host parts the web names) declare no other member: no Spotify login or token getter, no duplicate-name check, no chooser-based Artist lookup, no Latest Setlist lookup;
  - building the services with no setlist.fm key sends nothing and throws nothing; the missing-setlist.fm-key error appears on the first `getSetlist`, `findArtistCandidates` or `getSetlistPage` call, before any request.
- **AC-11** — *The core entry point exports only what the web uses.* Given `src/core/index.ts`, then it exports exactly the names below and no others:
  - **Steps and builders:** `createRunServices`, `createMemorySettingsStore`, `createMemorySetlistPlaylistRecords`, `findArtists`, `listSetlists`, `getSetlist`, `prepareSetlist`, `previewMatches`, `findSetlistPlaylist`, `createOrUpdateSetlistPlaylist`, `readSetlistId`.
  - **Admin login calls:** `buildAuthorizeUrl`, `computeCodeChallenge`, `generateCodeVerifier`, `generateState`, `exchangeAuthorizationCode`, `refreshAccessToken`, `fetchSpotifyAccount`.
  - **Errors the web maps or catches:** `PlaysetError`, `HttpError`, `ArtistNotFoundError`, `DescriptionTooLongError`, `MissingSetlistVersionError`, `NothingToAddError`, `PartlyCreatedPlaylistError`, `PartlyUpdatedPlaylistError`, `RateLimitError`, `RunCancelledError`, `SetlistChangedError`, `SetlistFmRateLimitError`, `SetlistFmRequestError`, `SetlistLinkError`, `SetlistNotFoundError`, `SpotifyAccountError`, `SpotifyPlaylistError`, `SpotifySearchError`, `TokenError`.
  - **Errors the kept steps can raise** (so every error a front-end can meet is still a visible `PlaysetError` subclass — Decision D4): `InvalidSetlistPageError`, `MissingSetlistFmApiKeyError`, `PlaylistRateLimitError`, `SpotifySearchRateLimitError`.
  - **Types:** `ArtistCandidate`, `ArtistCandidates`, `CreateOrUpdateResult`, `HostPlaylistServices`, `IncompleteStatus`, `Match`, `MatchOutcome`, `MatchPreview`, `NotAdded`, `Performance`, `PreparedSetlist`, `PrepareSetlistOptions`, `PreviewRow`, `RunServices`, `SetlistBrowsingServices`, `SetlistFmSetlist`, `SetlistPlaylistRecord`, `SetlistPlaylistRecords`, `SetlistSummaryPage`, `Show`, `SpotifyAccount`, `TokenGrant`.

  Every exported class whose name ends in "Error" is a subclass of `PlaysetError`.
- **AC-12** — *Settings live only in memory.* Given the core, then the `SettingsStore` seam has only its memory adapter; there is no file adapter, no default config directory and no environment reading. The memory settings store's existing tests pass unchanged, except its test of the always-empty config file path, which is deleted with the field (user decision in review).

### The web app is unchanged

- **AC-13** — *Web tests untouched.* Given the `node` and `client` test projects, when they run, then every test under `test/web/` passes, and the only change under `test/web/` is the harness's `createRunServices` call, which no longer passes `env` or `startCallbackReceiver`. Every export of `test/run/fixtures/*` that a web test imports still exists with the same values (`makeFakeClock`, `makeRoutedFetch`, `RecordedRequest`, `fixtureHv1`, `fixtureHv2`, `variant`, `fakeMatchSearch`, `hostOutcomes`, `nirvanaTacoma`, `portlandOnlyUnknownSongs`, `fixtureA`, `tooLongDescriptionSetlist`).
- **AC-14** — *Kept rule tests untouched.* Given the test files listed as **Kept unchanged** under "Existing tests", then none of them changes and all pass. They keep the Unknown Song, Incomplete Setlist, medley split, "+" split, Match, Host step and request-module rules tested.
- **AC-15** — *Whole build green, same web behaviour.* Given the Slice, then `npm test`, `npm run typecheck`, `npm run lint` and `npm run build` succeed. In a manual run of `npm run web`, Artist search, the Setlist list, a preview and a create behave and look exactly as before the Slice.

## Examples

Unless stated otherwise, setlist.fm and Spotify are fakes, the setlist.fm key is `sfm-test-key-0f3c9a`, and the clock starts at `T0 = 1795716000000`. Search fixtures are the existing ones under `test/setlistfm/fixtures/` (`search-arctic-monkeys.json`, `search-genesis.json`, `search-bon.json`). Ported tests keep the original examples of the deleted tests; the "Ported from" column names them.

### N1 — Artist-name normalisation (AC-1)

Each row: the search answers `{ "type": "artists", "itemsPerPage": 30, "page": 1, "total": 2, "artist": [ { "name": B, "mbid": X, … }, { "name": "<B> Tribute", "mbid": "6c3b9f2e-1a4d-4e8b-9f0a-2b3c4d5e6f70", … } ] }`. Run once with A typed and B in the answer, and once with B typed and A in the answer.

| A (typed) | B (setlist.fm) | `autoPick` is X? | Ported from |
|---|---|---|---|
| `arctic monkeys` | `Arctic Monkeys` | yes | find-artist |
| `  Arctic   Monkeys ` | `Arctic Monkeys` | yes | find-artist |
| `Arctic\tMonkeys` | `Arctic Monkeys` | yes | find-artist |
| `beyonce` | `Beyoncé` | yes | find-artist |
| `motorhead` | `Motörhead` | yes | find-artist |
| `sigur ros` | `Sigur Rós` | yes | find-artist |
| `Simon and Garfunkel` | `Simon & Garfunkel` | yes | find-artist, artist-plus-as-and |
| `Simon&Garfunkel` | `Simon & Garfunkel` | yes | find-artist |
| `Florence and the Machine` | `Florence + the Machine` | yes | artist-plus-as-and |
| `Florence & the Machine` | `Florence + the Machine` | yes | artist-plus-as-and |
| `florence and the machine` | `Florence + the Machine` | yes | artist-plus-as-and |
| `Florence+the Machine` | `Florence + the Machine` | yes | artist-plus-as-and |
| `Florence+the Machine` | `Florence and the Machine` | yes | artist-plus-as-and |
| `Florence+the Machine` | `Florence & the Machine` | yes | artist-plus-as-and |
| `Florence +the Machine` | `Florence & the Machine` | yes | artist-plus-as-and |
| `  Florence   +   the  Machine ` | `Florence and the Machine` | yes | artist-plus-as-and |
| `C and C Music Factory` | `C+C Music Factory` | yes | artist-plus-as-and |
| `The Beatles` | `The Beatles` | yes | artist-plus-as-and |
| `Florence the Machine` | `Florence + the Machine` | no ("+" becomes "and", it is not dropped) | artist-plus-as-and |
| `Florence Machine` | `Florence + the Machine` | no | artist-plus-as-and |
| `Arctic Monkey` | `Arctic Monkeys` | no | find-artist |
| `Beatles` | `The Beatles` | no | find-artist, artist-plus-as-and |
| `AC DC` | `AC/DC` | no | find-artist, artist-plus-as-and |
| `Guns N Roses` | `Guns N' Roses` | no | find-artist, artist-plus-as-and |
| `Panic at the Disco` | `Panic! at the Disco` | no | find-artist, artist-plus-as-and |
| `Mr Big` | `Mr. Big` | no | find-artist, artist-plus-as-and |

### N2 — Auto-pick (AC-2)

| Typed | setlist.fm answer (in order) | `autoPick` | Candidates | Ported from |
|---|---|---|---|---|
| `beyonce` | Beyoncé `859d0860-d480-4efd-970c-c05d5f1776b8` "American singer"; Beyoncé Tribute Band | `{ name: "Beyoncé", mbid: "859d0860-…", disambiguation: "American singer" }` | both | find-artist AC-12 |
| `Arctic Monkeys` | `search-arctic-monkeys.json` (Arctic Monkeys, Arctic Monkeys Tribute, The Arctic Monkeys Experience) | `{ name: "Arctic Monkeys", mbid: "ada7a83c-e3e1-40f1-93f9-3e73dbfd2c7c" }`, no disambiguation key | all 3 | find-artist AC-14 |
| `simon and garfunkel` | Simon & Garfunkel Tribute; Simon & Garfunkel `5d02f264-e225-41ff-83f7-d9b1f0b1874a`; Simon Garfunkel Story | `{ name: "Simon & Garfunkel", mbid: "5d02f264-…" }` (2nd result) | all 3 | find-artist AC-14 |
| `Florence and the Machine`, `Florence & the Machine`, `Florence+the Machine` | Florence Machine Tribute; Florence + the Machine `5fee3020-513b-48c2-b1f7-4681b01db0c6`; Florence | `{ name: "Florence + the Machine", mbid: "5fee3020-…" }`, 1 request | all 3 | artist-plus-as-and AC-14 |
| `Panic at the Disco` | Panic! at the Disco; Panic at the Discotheque | none | both, Panic! at the Disco first | artist-plus-as-and AC-14 |
| `Genesis` | `search-genesis.json` (two named "Genesis", then Genesis Owusu) | none | Genesis `8e3fcd7d-…` "English rock band", Genesis `2f4b1c6e-…` "US psychedelic rock band", Genesis Owusu | find-artist AC-16 |
| `Bon` | `search-bon.json` (14 results, none named "Bon") | none | the first 10, Bon Jovi … Bon Garçon; "Bon Entendeur" keeps "French electronic collective"; empty disambiguations absent | find-artist AC-16 |
| `Arctic Monkey` | `search-arctic-monkeys.json` | none | all 3, Arctic Monkeys first | find-artist AC-16 |
| `Beatles` | The Beatles `b10bbbfc-cf9e-42e0-be17-e2c3e1d2600d` (only result) | none | `[{ name: "The Beatles", mbid: "b10bbbfc-…" }]` | find-artist AC-16 |

### R1 — The Artist search on the real services (AC-3)

Real services built with the memory settings store `{ setlistfmApiKey: "sfm-test-key-0f3c9a" }` and a routed fake fetch.

| Case | Fake answers | Expected | Ported from |
|---|---|---|---|
| `Simon & Garfunkel` | 1 result | 1 request: `GET https://api.setlist.fm/rest/1.0/search/artists?artistName=Simon%20%26%20Garfunkel&sort=relevance&p=1`; headers `x-api-key: sfm-test-key-0f3c9a`, `accept: application/json`, `accept-language: en`; query keys exactly `artistName`, `p`, `sort` | find-artist AC-13, requests AC-5 |
| `Bon` | `search-bon.json` with `itemsPerPage: 10`, `total: 42` | exactly 1 request (no `p=2`) | find-artist AC-13 |
| `Arctic Monkeys`, then list Setlists of `ada7a83c-…` pages 1 and 2 | search; empty page 1 (`total: 1047`); page 2 with Fixture A | requests at T0+0, T0+500, T0+1000; the waits went through the injected sleep | requests AC-6 |
| `Arctic Monkeys` | 429 `Retry-After: 1`, 429 `Retry-After: 1`, then `search-arctic-monkeys.json` | 3 requests, all `/rest/1.0/search/artists`; sleeps include 1000 twice; result as N2's Arctic Monkeys row | requests AC-8 |
| `Arctic Monkeys` | HTTP 500 | setlist.fm request error with status 500; 1 request | requests AC-9 |
| `Arctic Monkeys` | settings store with no key (`createMemorySettingsStore()`), or key `""` | missing-setlist.fm-key error; 0 requests | api-key AC-3 |
| errors, key never shown | `Xyzzq Nonexistent` → 404; `Genesis` → 429 four times; `Genesis` → 503; no key | Artist-not-found (names "Xyzzq Nonexistent"), setlist.fm rate-limit (4 requests), request error (503), missing key; none of their texts contains `sfm-test-key-0f3c9a` | requests AC-11, api-key AC-11 |

### M1 — Fixture M, P1 revisited (AC-4, AC-5)

Fixture M (`test/fixtures/performances/fixture-m-pearl-jam-medleys.json`, Pearl Jam, Johan Cruijff ArenA, Amsterdam, 2026-07-08, id `5bf2a3c4`). Matches come from a fake Match search with PRD 0008's P1-revisited outcomes (the two "+" songs and Love/Hate are Misses). Ported from `test/run/medley-preview.test.ts`.

Keep-Tape decision: Yes for "Interstellar Overdrive", No for "Astronomy Domine" (asked in that order, both with Original Artist Pink Floyd).

| # | Title | Medley name |
|---|---|---|
| 1 | Interstellar Overdrive | Interstellar Overdrive / Astronomy Domine |
| 2 | Release | — |
| 3 | Daughter | Daughter / W.M.A. |
| 4 | W.M.A. | Daughter / W.M.A. |
| 5 | Even Flow + Alive | Even Flow + Alive / Black |
| 6 | Black | Even Flow + Alive / Black |
| 7 | Jeremy | Jeremy |
| 8 | Love/Hate | — |
| 9 | Baba O'Riley | Baba O'Riley / Won't Get Fooled Again |
| 10 | Won't Get Fooled Again | Baba O'Riley / Won't Get Fooled Again |
| 11 | Black | — |
| 12 | Porch + Yellow Ledbetter | Porch + Yellow Ledbetter |

- 12 Match searches in that order; progress 1 of 12 … 12 of 12 with those titles.
- 9 Matches in played order (Black twice); Misses: Even Flow + Alive — Pearl Jam, Love/Hate — Pearl Jam, Porch + Yellow Ledbetter — Pearl Jam. Playlist name `Pearl Jam – 2026-07-08 – Amsterdam`.
- Not-added list: `Astronomy Domine` (left-out Tape), `Kashmir / Whole Lotta Love` (snippet).
- Every Tape left out: not added `Interstellar Overdrive` (Tape), `Astronomy Domine` (Tape), `Kashmir / Whole Lotta Love` (snippet); "Interstellar Overdrive" and "Astronomy Domine" are never searched.
- Every Tape kept: not added only `Kashmir / Whole Lotta Love` (snippet); row 2 is Astronomy Domine, a Tape with Original Artist Pink Floyd, medley name `Interstellar Overdrive / Astronomy Domine`.
- Decision No then Yes: the first two searches are Astronomy Domine (position 2), then Release (3); the first not-added entry is `Interstellar Overdrive` (Tape).
- No not-added entry ever names a medley as its reason.

### M2 — Fixture A medley parts (AC-4)

PRD 0002 Fixture A (Arctic Monkeys, `63a5e2b7`), decision Yes for "I Want It All", No for "Mr. Blue Sky", fake Matches of PRD 0007's Fixture R. Rows 6 to 10:

| # | Title | Medley name |
|---|---|---|
| 6 | Mardy Bum | — |
| 7 | Teddy Picker | Teddy Picker / Crying Lightning |
| 8 | Crying Lightning | Teddy Picker / Crying Lightning |
| 9 | Cornerstone | Cornerstone |
| 10 | I Wanna Be Yours | — |

### M3 — A "+" song and an info-only medley (AC-5)

Fixture A's Show with `"sets": { "set": [ { "song": [ { "name": "Dead Star + In Your World" }, { "name": "Hysteria", "info": "Medley" } ] } ] }`: kept Performances "Dead Star + In Your World", "Hysteria"; the not-added list is empty; the decision is never asked.

### P1 — "+" titles (AC-6)

Fixture M's Show with one Set (ported from `test/run/plus-in-titles.test.ts`):

```json
"sets": { "set": [ { "song": [
  { "name": "Intro + Release", "tape": true },
  { "name": "Love + Hate" },
  { "name": "Porch + Yellow Ledbetter", "info": "Medley" },
  { "name": "Dumpweed / M+M's" }
] } ] }
```

Fake Matches: Intro + Release → `spotify:track:2aaaaaaaaaaaaaaaaaaaaa`; Love + Hate → `spotify:track:1kLqvSbhE2uUuS5WkzYcXy` ("Love & Hate"); Porch + Yellow Ledbetter → Miss; Dumpweed → `spotify:track:3bbbbbbbbbbbbbbbbbbbbb`; M+M's → `spotify:track:6gLqSwvK3pRzzWZGOS3e4W` ("M&M's").

- Decision Yes: asked exactly once, for "Intro + Release". Rows:

  | # | Title | Medley name |
  |---|---|---|
  | 1 | Intro + Release | — |
  | 2 | Love + Hate | — |
  | 3 | Porch + Yellow Ledbetter | Porch + Yellow Ledbetter |
  | 4 | Dumpweed | Dumpweed / M+M's |
  | 5 | M+M's | Dumpweed / M+M's |

  5 kept Performances; progress (1 of 5, Intro + Release) … (5 of 5, M+M's); 4 Matches in the order above; Misses `[Porch + Yellow Ledbetter — Pearl Jam]`.
- Decision No: not-added list `[Intro + Release (left-out Tape)]`; no search for "Intro + Release", "Intro" or "Release".

### P2 — The "&" search on the real services (AC-7)

The real services with a routed fake Spotify. Kept Performance "Love + Hate" by Pearl Jam (from P1). Spotify answers:

| Search sent (`q`, `limit=10`) | Answer |
|---|---|
| `track:"Love + Hate" artist:"Pearl Jam"` | no tracks |
| `Love + Hate Pearl Jam` | one track "Cold Little Heart" by Pearl Jam (does not verify) |
| `track:"Love & Hate" artist:"Pearl Jam"` | `1kLqvSbhE2uUuS5WkzYcXy` "Love & Hate", Pearl Jam, album "Love & Hate" |

Row 1 is "Love + Hate" → Match `spotify:track:1kLqvSbhE2uUuS5WkzYcXy`; exactly 3 searches, in that order; the decoded `q` of the second keeps "+" and of the third keeps "&".

Kept Performance "Love/Hate" by Pearl Jam with every search empty: exactly 2 searches (`track:"Love/Hate" artist:"Pearl Jam"`, `Love/Hate Pearl Jam`), a Miss, no "&" search.

### X1 — Removal checks (AC-8 to AC-12)

- `ls src/cli test/cli` → both missing.
- `package.json`: no `"bin"`, no `"dev"`, `"build"` is the client build only (today: `vite build --config vite.client.config.ts`); no `commander`, no `@inquirer/prompts`; `tsx` present.
- `grep -rn "runPlayset\|findLatestSetlist\|startCallbackReceiver\|startLoopbackReceiver\|findPlaylistsNamed\|looksLikeSetlistFmLink\|createFileSettingsStore\|RunFrontEnd\|ArtistChooser\|src/cli" src test` → no output.
- `grep -rn "process.env\|node:fs\|node:http\|node:os\|PLAYSET_AUTH_PORT\|getAccessToken\|Latest Setlist" src/core` → no output.
- A type-level test: `createRunServices({ settings, env: {} })` and `createRunServices({ settings, startCallbackReceiver: async () => { throw new Error("x"); } })` are compile errors (`@ts-expect-error`); the keys of the returned services are exactly the six of AC-10.
- `Object.keys(await import("src/core/index.ts"))` (values only) equals AC-11's value names; every name ending in "Error" is a `PlaysetError` subclass.
- Real services built with `createMemorySettingsStore()` (no key): building sends 0 requests; `getSetlist("63a5e2b7")`, `findArtistCandidates("Arctic Monkeys")` and `getSetlistPage("ada7a83c-e3e1-40f1-93f9-3e73dbfd2c7c", 1)` each reject with the missing-setlist.fm-key error, 0 requests.

### W1 — Web unchanged (AC-13 to AC-15)

- `git diff main -- test/web` shows only the harness's `createRunServices({ … })` call losing its `env: {}` and `startCallbackReceiver` lines.
- `npm test` (both projects), `npm run typecheck`, `npm run lint`, `npm run build` exit 0.
- Manual run: `npm run web`, search "Pearl Jam" → candidates; open the Artist → Setlist list with Load more; open a Setlist → preview streams rows; create → Setlist Playlist link; `/admin` status unchanged.

### AC coverage

| AC | Examples |
|---|---|
| AC-1 | N1 |
| AC-2 | N2 |
| AC-3 | R1 |
| AC-4 | M1, M2 |
| AC-5 | M1, M3 |
| AC-6 | P1 |
| AC-7 | P2 |
| AC-8 | X1 |
| AC-9 | X1 |
| AC-10 | X1 |
| AC-11 | X1 |
| AC-12 | X1 |
| AC-13 | W1 |
| AC-14 | W1 |
| AC-15 | W1 |

## Existing tests (for the user's approval)

Every existing test file under `test/` outside `test/web/`, and what happens to it. "Superseded by PRD 0020" goes in the PR next to each deleted or trimmed test. Ported tests live in new files written by the test-writer (suggested: `test/setlistfm/artist-names.test.ts` for AC-1 to AC-3, `test/run/steps-medleys-and-plus.test.ts` for AC-4 to AC-7), cite this PRD's ACs and keep the original examples.

### Deleted (whole file)

| File | What it tested | Where the rule lives on |
|---|---|---|
| `test/cli/args.test.ts`, `errors.test.ts`, `incomplete-output.test.ts`, `incomplete-shell.test.ts`, `medley-output.test.ts`, `output.test.ts`, `shell-api.test.ts`, `shell.test.ts`, `fixtures/fake-io.ts`, `fixtures/fake-shell-io.ts` | The CLI and the shell (PRD 0007, 0009; CLI parts of 0008, 0010, 0011) | Gone with the CLI |
| `test/run/run.test.ts` | `runPlayset` with fakes (PRD 0007 AC-44) | Steps tests (PRD 0012, 0014) |
| `test/run/cancellation.test.ts` | `runPlayset` cancellation, login wait, duplicate check | Preview cancellation stays (PRD 0012 AC-17, `steps-preview-create`; PRD 0014 AC-10) |
| `test/run/input-rules.test.ts` | Link vs Artist-name input rules, `RunInputError` | The web reads the id from a link itself (`readSetlistId`, PRD 0001 AC-1–14) |
| `test/run/incomplete-setlist.test.ts` | Unknown Songs / Incomplete Setlist in the CLI run (PRD 0011 AC-10–19) | `performances` tests, `steps-prepare` (PRD 0012 AC-11, AC-13), `run-steps-setlist-page` (PRD 0012 AC-8) |
| `test/run/medley-preview.test.ts` | Medley rows, not-added list, Tape medley questions, counts (PRD 0008 AC-11–15) | **Ported**: AC-4, AC-5 |
| `test/run/plus-in-titles.test.ts` | "+" Tape question, rows, counts (PRD 0010 AC-5, AC-6) | **Ported**: AC-6 |
| `test/run/host-cli-unchanged.test.ts` | CLI run unchanged by Host steps (PRD 0014 AC-22) | Gone with the CLI |
| `test/setlistfm/find-artist.test.ts` | Chooser-based Artist lookup (PRD 0005 AC-12–17) | **Ported**: AC-1, AC-2 (normalisation, auto-pick), AC-3 (request); chooser and cancel (AC-16 chooser half, AC-17) gone |
| `test/setlistfm/artist-plus-as-and.test.ts` | "+" in Artist names (PRD 0005 AC-12, AC-14 with PRD 0010) | **Ported**: AC-1, AC-2 |
| `test/setlistfm/api-key.test.ts` | Key from env / config file, hint, config dir (PRD 0005 AC-1–4, AC-11) | Missing key before any request: AC-3, AC-10 and PRD 0012 AC-3 / AC-6 tests; key never shown: AC-3. Env/file/hint/config dir gone |
| `test/setlistfm/default-config-dir.test.ts` | Default `~/.config/playset/` (PRD 0005 AC-4) | Gone |
| `test/setlistfm/latest-setlist.test.ts` | Latest Setlist search and single entry point (PRD 0005 AC-18–21) | Placeholder rule: `run-steps-setlist-page` (PRD 0012 AC-4, AC-8) |
| `test/settings/file-settings-store.test.ts` | File settings store | Gone (AC-12) |
| `test/spotify-auth/access-token.test.ts` | Cached / refreshed token for the CLI (PRD 0004 AC-18–25) | Refresh and 429: `stateless-calls` (PRD 0017 AC-3, AC-4) |
| `test/spotify-auth/config.test.ts` | Client id and redirect URI resolution (PRD 0004 AC-1–6) | Gone (web config, PRD 0016) |
| `test/spotify-auth/login.test.ts` | Loopback login flow (PRD 0004 AC-11–17) | Code exchange: `stateless-calls` (PRD 0017 AC-1, AC-2); admin login: web server tests |
| `test/spotify-auth/loopback-receiver.test.ts` | Loopback receiver (PRD 0004 AC-29–32) | Gone |
| `test/spotify-auth/token-cache.test.ts` | Token file, permissions, config dir, secret hygiene through the CLI login (PRD 0004 AC-26–28) | Secret hygiene of exchange, refresh and `/me` errors: `stateless-calls` (every error case there already checks no code, verifier or token) |
| `test/setlist-playlist/duplicate-check.test.ts` | Duplicate-name check (PRD 0006 AC-5–10) | Gone |

### Trimmed (file kept, some tests or helpers removed or changed)

| File | Change |
|---|---|
| `test/setlistfm/requests.test.ts` | Delete the tests that go through the chooser lookup or the Latest Setlist search: AC-5 "Artist search and setlist pages …", AC-6 "a search followed by two pages …", AC-8 "when a retry succeeds …", AC-9 "HTTP 500 to the Artist search …"; in AC-11 drop the cancelled, Artist-not-found and no-Setlist entries. All five are **ported** to AC-3. Every `getSetlist` test stays. |
| `test/setlistfm/complete-setlist.test.ts` | Keep "the Setlist note reaches the incomplete check" (PRD 0011 AC-6). Delete the L1 and L2 describes (PRD 0011 AC-7–9). |
| `test/setlistfm/run-steps-artists.test.ts` | Delete the `findLatestSetlist (G1)` describe (PRD 0012 AC-10). The "without an API key" test builds the client with an empty memory settings store instead of `env` / config dir. |
| `test/setlistfm/run-steps-setlist-page.test.ts` | Same change to its "without an API key" test. |
| `test/setlistfm/helpers.ts` | Drop `makeChooser`, `ENV_KEY`, `FILE_KEY`, `CONFIG_FILE`, `SPOTIFY_CLIENT_ID`, temp-dir and config-file helpers; `makeClient` uses a memory settings store. |
| `test/run/run-services.test.ts` | Delete the `getAccessToken` describe and the `findPlaylistsNamed` test. The Artist-lookup missing-key test calls `findArtistCandidates`. The builder passes no `env` / `startCallbackReceiver`. |
| `test/run/steps-preview-create.test.ts` | In AC-15 "no duplicate-name check, no token request and no creation", drop the duplicate-check and token assertions (the services no longer have them), keep "no creation". Delete the `createSetlistPlaylist — C1` describe (PRD 0012 AC-18; creation rules stay in PRD 0014 AC-15, AC-20, AC-21 tests and `create-setlist-playlist`). Builder passes no `env` / `startCallbackReceiver`. |
| `test/run/steps-prepare.test.ts` | Delete the AC-13 `.each` that compares the prepare step with `runPlayset`'s preview. |
| `test/run/steps-run-unchanged.test.ts` | Keep "the real services the core builds — the new setlist.fm services" and the AC-9 `getSetlist` test. Delete the AC-10 lookup test and the `runPlayset on the steps`, description-check and `playset command` describes (PRD 0012 AC-10, AC-19, AC-20). |
| `test/run/host-version.test.ts` | Delete "AC-1: the Latest Setlist from the Artist lookup keeps its versionId". |
| `test/run/errors-hierarchy.test.ts` | Drop `RunInputError` from the named lists and from the naming test (`RunCancelledError` stays). |
| `test/run/fixtures/fake-services.ts`, `typed-errors.ts`, `setlists.ts`, `host-setlists.ts`, `real-service-fakes.ts`, `call-recorder.ts`, `incomplete-setlists.ts` | Drop the front-end fakes (`makeFakeFrontEnd`, `ExitPromptError`), the token getter, duplicate check, Latest Setlist lookup and chooser data used only by deleted tests; `createRunServices` calls drop `env` / `startCallbackReceiver`. Every export a web test imports stays (AC-13). |
| `test/setlist-link/setlist-link.test.ts` | Delete the `looksLikeSetlistFmLink` tests (PRD 0001 AC-15–17 and their half of AC-18). |
| `test/setlist-playlist/create-setlist-playlist.test.ts` | AC-22 "every request across E3, E6, E7 and E11 …": drop the E3 duplicate-check requests (expected count 2 + 2 + 4 + 3 → 2 + 4 + 3). |
| `test/setlist-playlist/fixtures/fake-spotify.ts` | Drop the duplicate-check pages if nothing else uses them. |
| `test/spotify-auth/pkce.test.ts` | Delete the three tests that drive a CLI login: "AC-7: two logins in a row send two different valid code verifiers", "AC-8: the challenge sent in the authorize URL is the S256 challenge of the verifier sent to the token endpoint", "AC-9: two logins in a row send two different valid states". The verifier, challenge, state and authorize-URL unit tests stay. |
| `test/spotify-auth/helpers.ts` | Drop login hooks, token-cache, config-dir and redirect-URI helpers. |
| `test/settings/fixtures/temp-config.ts` | Drop temp-dir and file helpers; keep the constants `memory-settings-store.test.ts` imports. |
| `test/web/server/fixtures/harness.ts` | `createRunServices` call drops `env` and `startCallbackReceiver` (the only `test/web` change). |

### Kept unchanged

`test/http/*`, `test/matching/*`, `test/performances/*`, `test/run/host-records.test.ts`, `test/run/host-create-or-update.test.ts`, `test/run/host-preview-cache.test.ts`, `test/setlist-playlist/name-and-description.test.ts`, `test/setlist-playlist/update-setlist-playlist.test.ts`, `test/settings/memory-settings-store.test.ts`, `test/spotify-auth/stateless-calls.test.ts`, and every test file under `test/web/`.

## Changes to earlier PRDs

The historical PRDs are not edited; this list is their record. There is no PRD 0013 (Slice 13 was the design lock).

- **PRD 0001 — setlist.fm link:** AC-1 to AC-14 unchanged (the web reads the id). **AC-15, AC-16, AC-17** (looks like a setlist.fm link) are **removed**, with the link-check half of **AC-18**. Tests: `setlist-link.test.ts` trimmed.
- **PRD 0002 — Performances:** unchanged. Tests unchanged.
- **PRD 0003 — Matching:** unchanged. Tests unchanged.
- **PRD 0004 — Spotify login:** **AC-1 to AC-6** (client id, redirect URI, `PLAYSET_AUTH_PORT`), **AC-11 to AC-24** (loopback login, token cache, refresh for the CLI), **AC-26, AC-27** (token file, config dir) and **AC-29 to AC-32** (loopback receiver) are **removed**. **AC-7 to AC-10** (verifier, challenge, state, authorize URL) stay as unit rules; their "two logins in a row" and round-trip tests are removed. **AC-25** (429 on exchange or refresh) and **AC-28** (no secrets in errors) stay only through the stateless calls of PRD 0017 AC-1 to AC-6. Tests: `access-token`, `config`, `login`, `loopback-receiver`, `token-cache` deleted; `pkce` trimmed.
- **PRD 0005 — setlist.fm:** **AC-1, AC-2, AC-4** (key from env / config file, config dir) **removed**. **AC-3** stays as "missing key → typed error before any request"; its hint wording (env var, config file path) is no longer a requirement (Decision D1). **AC-5 to AC-10** stay; their Artist-search examples are **ported** to AC-3 here. **AC-11** stays for the errors that remain; the cancelled and no-Setlist errors are gone. **AC-12** and **AC-14** are **ported** to AC-1 and AC-2 here (through the find-Artists step). **AC-13** and **AC-15** stay (PRD 0012 AC-1, AC-3). **AC-16**: the first-10 rule stays (PRD 0012 AC-1); the chooser is **removed**. **AC-17** (chooser cancels) and **AC-18 to AC-21** (Latest Setlist search, single entry point) are **removed**; AC-18's placeholder rule lives on in PRD 0012 AC-4. Tests: `find-artist`, `artist-plus-as-and`, `api-key`, `default-config-dir`, `latest-setlist` deleted; `requests` trimmed.
- **PRD 0006 — Setlist Playlist:** **AC-5 to AC-10** (duplicate check, and creation after a duplicate warning) **removed**, with the duplicate-check parts of **AC-17, AC-18, AC-21, AC-22**. AC-1 to AC-4 and AC-11 to AC-22 otherwise unchanged. Tests: `duplicate-check` deleted; `create-setlist-playlist` AC-22 trimmed.
- **PRD 0007 — CLI:** **every AC (AC-1 to AC-44) removed**. Rules that outlive it: the description check before any Tape decision (PRD 0012 AC-14), the preview rows and not-added list (PRD 0012 AC-13, AC-15). Tests: all of `test/cli/` and `test/run/run.test.ts` deleted.
- **PRD 0008 — Medley split:** AC-1 to AC-9 unchanged. **AC-10** (CLI `[Medley]` marker text) **removed**. **AC-11** and **AC-12** are **ported** to AC-4 and AC-5 here. **AC-13** (CLI Tape questions per part) **removed**; "a Tape part counts as a Tape for the keep-Tape decision" stays in PRD 0012 AC-12. **AC-14**: the row, search, progress, Match and Miss counts are **ported** to AC-4; the Show-line counts and printed Miss list are removed. **AC-15** (no medley option) **removed**. Tests: `medley-preview` and `test/cli/medley-output` deleted.
- **PRD 0009 — Interactive shell:** **every AC (AC-1 to AC-25) removed**. Tests: `test/cli/shell*`, `incomplete-shell` deleted.
- **PRD 0010 — "+" in titles:** AC-1 to AC-4 and AC-7 to AC-17 unchanged. **AC-5** (CLI "+" Tape question) **ported** to AC-6 here as the keep-Tape decision. **AC-6** **ported** to AC-6 here. **AC-13** additionally tested through the preview step (AC-7 here). Tests: `test/run/plus-in-titles` deleted; `test/performances/plus-in-titles` and `test/matching/plus-*` unchanged.
- **PRD 0011 — Incomplete Setlists:** AC-1 to AC-6 unchanged. **AC-7 to AC-9** (newest complete Setlist search) **removed**. **AC-10 to AC-13, AC-15, AC-16, AC-18, AC-19** (CLI warnings, offer, shell, CLI run) **removed**. **AC-14** stays through the prepare step (PRD 0012 AC-13). **AC-17**: "never searched, never a Miss" stays through the prepare step's kept Performances; the CLI printing is removed. Tests: `test/run/incomplete-setlist`, `test/cli/incomplete-*` deleted; `complete-setlist` trimmed.
- **PRD 0012 — Run steps:** AC-1 to AC-9 and AC-11 to AC-17 stay. **AC-10** (find-Latest-Setlist step) and **AC-18** (create step; creation stays in PRD 0014 AC-15) **removed**. **AC-19 to AC-21** (`runPlayset` and the CLI unchanged) **removed**. AC-13's "same list as `runPlayset`" comparison and AC-15's "no duplicate-name check" assertion go with them. Tests: `steps-run-unchanged`, `steps-prepare`, `steps-preview-create`, `run-steps-artists`, `run-steps-setlist-page`, `run-services` trimmed.
- **PRD 0014 — Host playlists:** AC-1 stays, except its "Latest Setlist keeps its versionId" case (**removed**). **AC-22** (`runPlayset` / CLI unchanged) **removed**. All other ACs unchanged. Tests: `host-cli-unchanged` deleted; `host-version` trimmed.
- **PRD 0015 — Web contract:** unchanged; its "PRD 0007 unchanged" note is moot.
- **PRD 0016 — Web server:** unchanged. Its error catalogue still maps the missing-setlist.fm-key error to E-25 without its wording (AC-11, AC-13, AC-17 there). The comment "written for the CLI" in the catalogue is reworded by this Slice.
- **PRD 0017 — Web admin server:** unchanged. Its non-goal "no change to the CLI's login" is moot; its stateless calls are now core's only Spotify login code.
- **PRD 0018 — Web client:** unchanged ACs. Its shared-file note `"build": "vite build && vite build --config vite.client.config.ts"` is superseded: the CLI half goes (AC-8).
- **PRD 0019 — Admin page:** unchanged.

## Shared-file changes (the orchestrator does these, in this Slice's branch)

- **`docs/adr/0003-web-only-front-end.md`** (new): "The web app is the only front-end". The CLI's prompts confused users and the web app covers the whole flow, so the CLI and its core-only code are deleted rather than kept in step. Consequences: per-user Spotify login and private playlists are gone (every Setlist Playlist is public in the Host Account, ADR 0002); core may assume the web's choices (Tapes always left out, no Latest Setlist); ADR 0001's "`runPlayset` is rebuilt on the steps" and ADR 0002's "The CLI keeps per-user login" are superseded. Considered: keeping the CLI as a thin client of the web API (rejected: nobody uses it, and it is still a second front-end to keep working).
- **`docs/adr/0001`, `docs/adr/0002`:** one line each, "Superseded in part by ADR 0003".
- **`package.json`** + regenerated lockfile: remove `bin`, `dev`, the CLI half of `build`, `commander`, `@inquirer/prompts`; keep `tsx`; oxlint stays pinned.
- **`vite.config.ts`:** remove the `build:` block, keep `test:`.
- **`src/core/index.ts`:** exactly AC-11's exports; header comment reworded (no "run from a link or Artist name", no `RunFrontEnd`).
- **`CLAUDE.md`:** intro (no "`playset` CLI today"); Commands (`build` = web client only, drop `dev`); Architecture (`run` bullet without `runPlayset`, `findLatestSetlist`, `createSetlistPlaylist` step; `settings` bullet memory adapter only; `spotify-auth` bullet = PKCE helpers and stateless calls; "Still Node-only in core" = only `node:crypto` in PKCE; drop the `src/cli/` bullet); Product rules (drop the Input/Latest Setlist rule, the Tape question, the incomplete offer, confirm and duplicate warning, "new private playlist per run", "CLI only", "CLI secrets"); Workflow (drop `src/cli/` from module ownership).
- **`GLOSSARY.md`:** Setlist Playlist (drop "The CLI makes a new one on every run"); Tape (a Tape is never added: drop "only when the user opts in"); remove **Latest Setlist**.
- **`README.md`:** CLI bullet, CLI redirect URI, `## CLI` section, build row.
- **`docs/phases/web-ui.md`:** the lines naming the CLI ("The CLI stays as it is").
- **`.claude/rules/web-server.md`** line 25; **`.claude/agents/implementer.md`**; **`.claude/skills/implementing/SKILL.md`** (`cli` domain lines).
- Not shared, the Slice's own edits: `src/web/server/main.ts` (call site), `src/web/server/catalogue.ts` line 2 comment ("written for the CLI" → the core's own wording).

## Decisions

- **D1 — `MissingSetlistFmApiKeyError` stays, with a hint that names only the settings store (answers the brief's open question; reworded in review by user decision).** The error is still raised before any request (AC-3, AC-10). Its hint no longer names the environment variable or config file, which the core no longer reads; the wording is not tested, because the web server checks the key at start-up (PRD 0016 config) and maps this error to E-25 without its wording, so a Visitor never sees it.
- **D2 — Ports go through the steps, not through internals.** The normalisation table is tested through `findArtists` on a fake search, not through the internal name comparison, so the test checks what the web sees (`autoPick`).
- **D3 — The keep-Tape decision stays in the prepare step** (Non-goals). Ported medley and "+" examples keep their original Tape answers, so the examples stay byte-for-byte the old ones.

- **D4 — The four errors the kept steps can raise stay exported** (`InvalidSetlistPageError`, `MissingSetlistFmApiKeyError`, `PlaylistRateLimitError`, `SpotifySearchRateLimitError`), although `src/web` does not import them today (user decision).
- **D5 — The settings store is required by `createRunServices`** (user decision): with the file adapter gone there is no sensible default, so a missing store is a type error instead of a silent "no key".

## Glossary terms used

- **Setlist** — as defined in GLOSSARY.md.
- **Show** — as defined in GLOSSARY.md.
- **Artist** — as defined in GLOSSARY.md.
- **Set** — as defined in GLOSSARY.md.
- **Performance** — as defined in GLOSSARY.md.
- **Tape** — as defined in GLOSSARY.md.
- **Cover** — as defined in GLOSSARY.md.
- **Original Artist** — as defined in GLOSSARY.md.
- **Latest Setlist** — as defined in GLOSSARY.md today; removed from the glossary by this Slice (used here only to name what goes).
- **Unknown Song** — as defined in GLOSSARY.md.
- **Incomplete Setlist** — as defined in GLOSSARY.md.
- **Setlist Playlist** — as defined in GLOSSARY.md.
- **Host Account** — as defined in GLOSSARY.md.
- **Visitor** — as defined in GLOSSARY.md.
- **Match** — as defined in GLOSSARY.md.
- **Miss** — as defined in GLOSSARY.md.

"Exact match", "medley name", "part", "snippet", "filtered query", "plain-text retry", "kept Performances", "not-added list" and "preview row" are PRD-local words from PRDs 0003, 0005, 0008 and 0012, not glossary terms.
