# PRD 0022 — Artist suggestions in the web contract

Status: Implemented
Slice: 22
Depends on: 0020
Module: src/web/shared (owner). Approved scope widening (minimal, to keep the build green): `src/web/server` (the Artist search answer's shaping and the admin status config list) and the existing server and client tests and fixtures listed under "Changes to earlier PRDs".

## Problem

The web contract (PRD 0015) has one way to find an **Artist**: the submit-time Artist search (`GET /api/artists`), answered with up to 10 Artist candidates. The web app is about to suggest Artists while the **Visitor** types (Slices 21, 23 and 24, `docs/phases/artist-suggestions.md`), and to fall back to MusicBrainz when setlist.fm finds no Artist for the name. Without one agreed shape, the server (Slice 23) and the client (Slice 24) would each invent their own answer for "Artists matching what is typed so far", their own timing and size numbers, and their own way of saying whether a candidate came from setlist.fm or from MusicBrainz. The admin status also has no label for the new optional MusicBrainz contact setting, so `/admin` couldn't say that the fallback is off.

## Goal

The contract describes the Artist suggestions route, its query, its answer and the errors it may give, the numbers both halves share (shortest name, most suggestions, debounce wait), the `source` of every Artist candidate, and the "MusicBrainz contact" config label. The server already sends the new candidate field and the new label, so the app stays green before Slices 23 and 24 use them.

## Non-goals

- **No suggestions route on the server.** The server does not answer `GET /api/artist-suggestions` in this Slice: an unknown `/api` path keeps answering `NOT_FOUND` (PRD 0016) until Slice 23 adds the route, its rate limit, cache and MusicBrainz client.
- **No MusicBrainz candidates yet.** On this branch every candidate the server sends comes from setlist.fm. Passing through a MusicBrainz candidate's `source: "musicbrainz"` on `GET /api/artists` is Slice 21 (core) and Slice 23 (server tests).
- **No reading of the MusicBrainz contact setting.** The server reports "MusicBrainz contact" as missing whatever the env holds; reading and validating it is Slice 23.
- **No client change in what the Visitor sees.** The client doesn't show `source`, doesn't call the suggestions route and doesn't debounce. Typing in the Artist input still sends no request (PRD 0018 AC-6) until Slice 24. The admin page shows whatever config list the server sends (PRD 0019 AC-10), so it shows the new label without a code change.
- **No `autoPick` field.** The web still never sends one, in either answer. The auto-pick rule (exact normalised name match among setlist.fm candidates; never a MusicBrainz candidate) stays a core rule, not a contract field.
- **No new error code.** MusicBrainz trouble is never an error; the 8 codes of PRD 0015 stay.
- **No on/off field for the MusicBrainz fallback** in the admin status (see Decision 4).
- **No change to the Setlist page, Setlist link, Setlist status, preview stream or create shapes.** `artistsResponseSchema` changes only through the candidate's `source`; its 10-candidate cap stays.
- **No inner-whitespace collapsing in the contract.** The suggestions query is only trimmed; collapsing "arctic   monkeys" is the core's job (Slice 21).
- **No glossary change in this Slice:** "Artist suggestion" becomes a glossary term through Slice 21 (see Open questions).

## User stories

- As the developer of the web server, I want one schema for the suggestions query, so that a too-short, too-long or repeated name is always `INVALID_INPUT` and never reaches the core.
- As the developer of the web client, I want the suggestion shape, the shortest name and the debounce wait from the contract, so that the field sends requests only when the server will accept them.
- As a Visitor who misspells an Artist, I want each suggestion to say where it came from, so that a fuzzy MusicBrainz match can be told apart from setlist.fm's own Artist.
- As the Host Account's admin, I want `/admin` to show "MusicBrainz contact" as missing when it isn't set, so that I know why misspelt names find nothing.

## Words used in this PRD

PRD 0015's PRD-local words ("contract", "schema", "parses", "is rejected") keep their meanings. These are added; none is a glossary term:

- **Artist candidate**: one entry of the Artist search answer (PRD 0015's `ArtistCandidate`).
- **Artist suggestion**: one entry of the suggestions answer: an Artist matching the name typed so far. It has the same shape as an Artist candidate.
- **Source**: where an Artist candidate or suggestion was found: `setlistfm` (setlist.fm's Artist search) or `musicbrainz` (MusicBrainz's Artist search, used only when setlist.fm has none).

## The contract change

### Route (added)

| Key | Method | Path | Request | Success answer |
|---|---|---|---|---|
| `artistSuggestions` | GET | `/api/artist-suggestions` | Q `{ name }`, no body | 200 `{ artists: ArtistSuggestion[] }` |

All 10 routes of PRD 0015 keep their keys and paths.

### Shapes

| Shape | Fields |
|---|---|
| `ArtistCandidate` (changed) | `name` (non-empty), `mbid` (mbid, lower-cased), `disambiguation?` (non-empty), **`source`** (`"setlistfm"` or `"musicbrainz"`, required) |
| `ArtistSuggestion` (added) | exactly the `ArtistCandidate` shape: one schema for both routes |

Both are strict: an unknown key is rejected, `null` is never a value.

### Route answers

| Answer | Shape |
|---|---|
| Artist search (changed) | `{ artists: ArtistCandidate[] }`, at most 10. Every candidate carries `source`. No results is `{ artists: [] }`. |
| Artist suggestions (added) | `{ artists: ArtistSuggestion[] }`, at most 8, in the server's order. No suggestions is `{ artists: [] }` (an answer, never `NOT_FOUND`). Strict. |

### Errors of the suggestions route (meanings, for Slices 23 and 24)

| Code | When |
|---|---|
| `INVALID_INPUT` | the name is missing, shorter than 2 or longer than 200 characters after trimming, or given more than once |
| `RATE_LIMITED` | the suggestions limit per IP is reached, or setlist.fm still answers 429; with `Retry-After` in whole seconds |
| `UPSTREAM_UNAVAILABLE` | setlist.fm fails or can't be reached |
| `INTERNAL` | anything else |

MusicBrainz trouble (busy, timeout, no contact configured) is never an error: the answer then holds setlist.fm's suggestions, or none.

### Constants

| Constant | Value |
|---|---|
| `ROUTES.artistSuggestions` | `/api/artist-suggestions` |
| `ARTIST_SUGGESTION_SOURCES` (added), in this order | `setlistfm`, `musicbrainz` |
| `LIMITS.artistSuggestionMinLength` (added) | 2 (characters, after trimming) |
| `LIMITS.artistSuggestionsMax` (added) | 8 |
| `LIMITS.artistSuggestionDebounceMs` (added) | 300 (milliseconds the client waits after the last keystroke) |
| `CONFIG_ITEMS`, in this order | `setlist.fm API key`, `Spotify client id`, `Host Account id`, `Cookie secret`, **`MusicBrainz contact`** (env `PLAYSET_MUSICBRAINZ_CONTACT`, server only) |

`LIMITS` now holds "bounds and timings Playset chooses" (not setlist.fm, MusicBrainz or Spotify limits). `CONFIG_ITEMS` now lists the required settings **and** the optional ones whose absence turns a feature off; settings with defaults (rate limits, port, data file) stay unlisted.

### Export names (added)

| Kind | Names |
|---|---|
| Constants | `ARTIST_SUGGESTION_SOURCES`; the three new `LIMITS` keys |
| Request schemas | `artistSuggestionsQuerySchema` |
| Building-block schemas | `artistSuggestionSchema` |
| Answer schemas | `artistSuggestionsResponseSchema` |
| Types | `ArtistSuggestionsQuery`, `ArtistSuggestion`, `ArtistSuggestionsResponse`, `ArtistSuggestionSource` |

All are exported from the contract's entry point like the others. PRD 0015 AC-26 (imports only `zod` or the contract's own files) holds for the new code.

## Acceptance criteria

### Contract constants

- **AC-1** — Given the contract, when its route paths are read, then `artistSuggestions` is `/api/artist-suggestions`, the 10 routes of PRD 0015 AC-1 keep their paths, and there are exactly 11 keys.
- **AC-2** — Given the contract, when its limits and error codes are read, then `LIMITS` is exactly `{ artistNameMaxLength: 200, setlistLinkMaxLength: 2048, versionIdMaxLength: 64, pageMax: 1000, pageDefault: 1, topArtistsMax: 10, usageDays: 30, artistSuggestionMinLength: 2, artistSuggestionsMax: 8, artistSuggestionDebounceMs: 300 }`, and the error codes are still exactly the 8 of PRD 0015, in the same order (no new code).
- **AC-3** — Given the contract, when the sources are read, then `ARTIST_SUGGESTION_SOURCES` is exactly `["setlistfm", "musicbrainz"]`, in that order.
- **AC-4** — Given the contract, when the config labels are read, then `CONFIG_ITEMS` is exactly `["setlist.fm API key", "Spotify client id", "Host Account id", "Cookie secret", "MusicBrainz contact"]`, in that order, and none of them is an env name (such as `PLAYSET_MUSICBRAINZ_CONTACT`).

### Suggestions query

- **AC-5** — Given the suggestions query, when it is parsed, then `name` is trimmed and parses when the trimmed name has 2 to 200 characters; inner whitespace is kept as sent. It is rejected when `name` is missing, empty, only whitespace, 1 character after trimming, longer than 200 characters after trimming, or given more than once (a list). Other query keys are ignored and dropped from the parsed value.

### Candidates and suggestions

- **AC-6** — Given an Artist candidate or an Artist suggestion, when it is parsed, then it parses with a non-empty `name`, an mbid (lower-cased), `disambiguation` absent or non-empty, and `source` equal to `setlistfm` or `musicbrainz`. It is rejected when `source` is missing, `null`, empty, differently cased (`SetlistFm`) or any other value (such as `spotify`), and when it has an unknown key (such as `score` or `autoPick`). The candidate schema and the suggestion schema accept and reject exactly the same values.
- **AC-7** — Given an Artist search answer, when it is parsed, then `{ artists: [...] }` with 0 to 10 candidates parses, each carrying a `source`, setlist.fm and MusicBrainz candidates alike. It is rejected when any candidate lacks `source`, with 11 candidates, and with an `autoPick` key at the top level (PRD 0015 AC-5's other rejections still hold).
- **AC-8** — Given an Artist suggestions answer, when it is parsed, then `{ artists: [...] }` with 0 to 8 suggestions parses, in the order given, and `{ artists: [] }` parses. It is rejected with 9 suggestions, when any suggestion lacks `source`, with an unknown key at the top level (such as `fallback`) or in a suggestion, with a suggestion's `disambiguation` of `""` or `null`, and with a suggestion's mbid that isn't an mbid.

### Admin status

- **AC-9** — Given an admin status answer, when it is parsed, then a config entry `{ name: "MusicBrainz contact", present }` parses with `present` `true` or `false`, and so does a full answer whose `config` lists all 5 labels. A config entry named `PLAYSET_MUSICBRAINZ_CONTACT`, `MusicBrainz` or `musicbrainz contact` is rejected, and so is one with a `value` key. A `config` list without "MusicBrainz contact" still parses (the contract fixes the labels, not the list's length).

### Types

- **AC-10** — Given the inferred types, when they are checked at compile time, then `ArtistSuggestionSource` is exactly `"setlistfm" | "musicbrainz"`; `ArtistCandidate` and `ArtistSuggestion` are both exactly `{ name: string; mbid: string; disambiguation?: string; source: ArtistSuggestionSource }` and have no `autoPick`; `ArtistSuggestionsQuery` is `{ name: string }`; `ArtistSuggestionsResponse` is `{ artists: ArtistSuggestion[] }`; `ArtistsResponse` is `{ artists: ArtistCandidate[] }`; `ConfigItem` is exactly the union of the 5 labels of AC-4; each new schema's parse result is its type.

### Server (scope widening)

- **AC-11** — Given setlist.fm answers the Artist search with candidates, when `GET /api/artists?name=…` is asked, then the app answers 200 with every candidate in setlist.fm's order, each holding exactly `name`, `mbid`, `disambiguation` (only when setlist.fm gives one) and `source: "setlistfm"`, and the body passes the contract's Artist search answer schema. `autoPick` is still never sent. Given setlist.fm finds no Artist, then the answer is still `{ "artists": [] }`. This holds whether the find-Artists step gives no `source` (this branch) or gives `source: "setlistfm"` (after Slice 21).
- **AC-12** — Given a valid admin cookie, when `GET /api/admin/status` is asked, then `config` is the 5 contract labels in contract order, the first four `present: true` and `{ "name": "MusicBrainz contact", "present": false }` last, whatever the env holds. The body passes the contract's admin status schema, and no env name or value appears in it. Everything else of PRD 0017 AC-22 holds.

### Client (scope widening)

- **AC-13** — Given the client's API client, when an Artist search answer carries candidates with `source`, then the call resolves with them exactly as parsed by the contract, `source` included. Given an answer where a candidate has no `source`, or `source: "spotify"`, then the call fails with the `INTERNAL` client error of PRD 0018 AC-49 ("Something went wrong on our side." / "Please try again in a minute."). The search request itself is unchanged (PRD 0018 AC-47).

## Examples

### S1 — Routes, limits, sources, labels (AC-1 to AC-4)

```json
{
  "artists": "/api/artists",
  "artistSetlists": "/api/artists/:mbid/setlists",
  "setlistLinks": "/api/setlist-links",
  "setlist": "/api/setlists/:id",
  "setlistPreview": "/api/setlists/:id/preview",
  "setlistPlaylist": "/api/setlists/:id/playlist",
  "adminLogin": "/admin/login",
  "adminCallback": "/admin/callback",
  "adminStatus": "/api/admin/status",
  "adminLogout": "/api/admin/logout",
  "artistSuggestions": "/api/artist-suggestions"
}
```

Limits: `{ "artistNameMaxLength": 200, "setlistLinkMaxLength": 2048, "versionIdMaxLength": 64, "pageMax": 1000, "pageDefault": 1, "topArtistsMax": 10, "usageDays": 30, "artistSuggestionMinLength": 2, "artistSuggestionsMax": 8, "artistSuggestionDebounceMs": 300 }`.
Error codes: `["INVALID_INPUT","NOT_FOUND","RATE_LIMITED","UPSTREAM_UNAVAILABLE","PLAYLISTS_UNAVAILABLE","SETLIST_CHANGED","NOT_ADMIN","INTERNAL"]` (unchanged).
Sources: `["setlistfm","musicbrainz"]`.
Config items: `["setlist.fm API key","Spotify client id","Host Account id","Cookie secret","MusicBrainz contact"]`; `PLAYSET_MUSICBRAINZ_CONTACT` is not among them.

### S2 — Suggestions query (AC-5)

Query as Express gives it:

| Query | Result |
|---|---|
| `{ "name": "U2" }` | `{ name: "U2" }` (2 characters, the shortest) |
| `{ "name": "MØ" }` | `{ name: "MØ" }` |
| `{ "name": "  radiohed " }` | `{ name: "radiohed" }` |
| `{ "name": "arctic   monky" }` | `{ name: "arctic   monky" }` (inner spaces kept) |
| `{ "name": "Arct", "_": "1764320000" }` | `{ name: "Arct" }` (`_` dropped) |
| `{ "name": "A".repeat(200) }`, `{ "name": " " + "A".repeat(200) + " " }` | parses |
| `{ "name": "A" }`, `{ "name": " A " }` | rejected (1 character) |
| `{ "name": "A".repeat(201) }` | rejected |
| `{}`, `{ "name": "" }`, `{ "name": "   " }` | rejected |
| `{ "name": ["Radiohead", "Muse"] }` | rejected (repeated key) |

### S3 — One candidate / suggestion (AC-6)

| Value | Result |
|---|---|
| `{ "name": "Radiohead", "mbid": "a74b1b7f-71a5-4011-9441-d0b5e4122711", "disambiguation": "English rock band", "source": "setlistfm" }` | parses, unchanged |
| `{ "name": "Radiohead", "mbid": "A74B1B7F-71A5-4011-9441-D0B5E4122711", "source": "musicbrainz" }` | parses, mbid lower-cased, no `disambiguation` key |
| `{ "name": "Radiohead", "mbid": "a74b1b7f-71a5-4011-9441-d0b5e4122711" }` | rejected (no `source`) |
| the first value with `"source": null`, `""`, `"SetlistFm"` or `"spotify"` | rejected |
| the first value with `"score": 100` or `"autoPick": true` | rejected (unknown key) |
| the first value with `"disambiguation": ""` | rejected |

Each row gives the same result with the candidate schema and with the suggestion schema.

### S4 — Artist search answer (AC-7)

PRD 0015 X3's Genesis search, now with sources:

```json
{ "artists": [
  { "name": "Genesis", "mbid": "8e3fcd7d-bda1-4ca0-b987-b8528d2ee74e", "disambiguation": "English rock band", "source": "setlistfm" },
  { "name": "Genesis", "mbid": "2f4b1c6e-0d3a-4e5b-8c7d-9e0f1a2b3c4d", "disambiguation": "US psychedelic rock band", "source": "setlistfm" },
  { "name": "Genesis Owusu", "mbid": "4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d", "source": "setlistfm" }
] }
```

It parses. A MusicBrainz fallback answer for "radiohed" parses too:
`{ "artists": [ { "name": "Radiohead", "mbid": "a74b1b7f-71a5-4011-9441-d0b5e4122711", "disambiguation": "English rock band", "source": "musicbrainz" } ] }`.

Rejected: the Genesis answer with `"source"` removed from Genesis Owusu; the same with `"autoPick": { "name": "Genesis" }` added at the top level; 11 candidates each with `source`.

### S5 — Artist suggestions answer (AC-8)

Typed "arct" (setlist.fm has Artists):

```json
{ "artists": [
  { "name": "Arctic Monkeys", "mbid": "ada7a83c-e3e1-40f1-93f9-3e73dbfd2c7c", "source": "setlistfm" },
  { "name": "Arctic Monkeys Tribute", "mbid": "5b0c1a4e-2f0e-4f1a-9a77-1d2b3c4d5e6f", "source": "setlistfm" },
  { "name": "The Arctic Monkeys Experience", "mbid": "7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f", "source": "setlistfm" }
] }
```

It parses, in this order. Typed "radiohed" (setlist.fm none, MusicBrainz close match): S4's Radiohead answer parses as a suggestions answer. Typed "xq" (nothing anywhere, or MusicBrainz busy): `{ "artists": [] }` parses.

| Change | Result |
|---|---|
| 8 suggestions (each with `source`) | parses |
| 9 suggestions | rejected |
| top-level `"fallback": "used"` | rejected (unknown key) |
| a suggestion with `"score": 92` | rejected (unknown key) |
| a suggestion with no `source` | rejected |
| a suggestion's `"disambiguation": ""` or `null` | rejected |
| a suggestion's `"mbid": "a74b1b7f"` | rejected |

### S6 — Admin status config (AC-9)

PRD 0015 X9's status with this `config` parses:

```json
"config": [
  { "name": "setlist.fm API key", "present": true },
  { "name": "Spotify client id", "present": true },
  { "name": "Host Account id", "present": true },
  { "name": "Cookie secret", "present": true },
  { "name": "MusicBrainz contact", "present": false }
]
```

So does the same with `"MusicBrainz contact"` `present: true`, and PRD 0015 X9's original four-entry list. Rejected: `{ "name": "PLAYSET_MUSICBRAINZ_CONTACT", "present": false }`, `{ "name": "MusicBrainz", "present": false }`, `{ "name": "musicbrainz contact", "present": false }`, `{ "name": "MusicBrainz contact", "present": true, "value": "ops@example.org" }`.

### S7 — Types (AC-10)

```ts
expectTypeOf<ArtistSuggestionSource>().toEqualTypeOf<"setlistfm" | "musicbrainz">();
expectTypeOf<ArtistCandidate>().toEqualTypeOf<{ name: string; mbid: string; disambiguation?: string | undefined; source: "setlistfm" | "musicbrainz" }>();
expectTypeOf<ArtistSuggestion>().toEqualTypeOf<ArtistCandidate>();
expectTypeOf<ArtistSuggestion>().not.toHaveProperty("autoPick");
expectTypeOf<ArtistSuggestionsQuery>().toEqualTypeOf<{ name: string }>();
expectTypeOf<ArtistSuggestionsResponse>().toEqualTypeOf<{ artists: ArtistSuggestion[] }>();
expectTypeOf<ConfigItem>().toEqualTypeOf<
  "setlist.fm API key" | "Spotify client id" | "Host Account id" | "Cookie secret" | "MusicBrainz contact">();
expectTypeOf(artistSuggestionsResponseSchema.parse).returns.toEqualTypeOf<ArtistSuggestionsResponse>();
```

### S8 — Server Artist search (AC-11)

`GET /api/artists?name=%20%20Genesis%20` with setlist.fm's Genesis search payload (PRD 0016 X4) → 200, exactly S4's Genesis answer (every candidate `"source": "setlistfm"`, Genesis Owusu without `disambiguation`).

`GET /api/artists?name=Arctic%20Monkeys` (the core auto-picks) → 200:

```json
{ "artists": [
  { "name": "Arctic Monkeys", "mbid": "ada7a83c-e3e1-40f1-93f9-3e73dbfd2c7c", "source": "setlistfm" },
  { "name": "Arctic Monkeys Tribute", "mbid": "5b0c1a4e-2f0e-4f1a-9a77-1d2b3c4d5e6f", "source": "setlistfm" },
  { "name": "The Arctic Monkeys Experience", "mbid": "7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f", "source": "setlistfm" }
] }
```

The body text contains no `autoPick`. `GET /api/artists?name=Pearl%20Jam` while the Host Account is not connected → 200 with Pearl Jam and Pearl Jam Tribute, each `"source": "setlistfm"`. `GET /api/artists?name=Xyzzq%20Nonexistent` (setlist.fm 404) → 200 `{ "artists": [] }`.

### S9 — Server admin status (AC-12)

With every required setting set and `PLAYSET_MUSICBRAINZ_CONTACT=ops@example.org` in the env, `GET /api/admin/status` with a valid admin cookie → 200, `config` exactly S6's list (MusicBrainz contact `present: false`). The body contains neither `PLAYSET_MUSICBRAINZ_CONTACT` nor `ops@example.org`. Without that env entry the `config` is the same.

### S10 — Client API search (AC-13)

Fetch answers `GET /api/artists?name=Sigur%20R%C3%B3s` with 200 `{ "artists": [ { "name": "Sigur Rós", "mbid": "F6F2A6F3-0B3B-4C0E-8C7A-2D5E7F9A1B3C", "disambiguation": "Icelandic post-rock band", "source": "setlistfm" } ] }` → the call resolves with `{ artists: [ { name: "Sigur Rós", mbid: "f6f2a6f3-0b3b-4c0e-8c7a-2d5e7f9a1b3c", disambiguation: "Icelandic post-rock band", source: "setlistfm" } ] }`.

The same answer without `"source"`, or with `"source": "spotify"` → the call fails with code `INTERNAL`, message "Something went wrong on our side.", hint "Please try again in a minute.".

### AC coverage

| AC | Examples |
|---|---|
| AC-1 | S1 |
| AC-2 | S1 |
| AC-3 | S1 |
| AC-4 | S1 |
| AC-5 | S2 |
| AC-6 | S3 |
| AC-7 | S4 |
| AC-8 | S5 |
| AC-9 | S6 |
| AC-10 | S7 |
| AC-11 | S8 |
| AC-12 | S9 |
| AC-13 | S10 |

## Changes to earlier PRDs

Every earlier PRD was checked.

- **PRD 0015 — Web contract:** changed.
  - AC-1: there are now 11 route keys (adds `artistSuggestions`); superseded by AC-1.
  - AC-2: the limits gain three values and the config items gain "MusicBrainz contact"; superseded by AC-2 and AC-4.
  - AC-5: each candidate also needs `source`; superseded by AC-6 and AC-7. Its other rejections (11 candidates, `autoPick`, empty or `null` disambiguation, bad mbid) still hold.
  - AC-22: the config labels are the 5 of AC-4; superseded by AC-9 for the label list. Everything else holds.
  - AC-24 (strictness): unchanged rule, now also covers the suggestions answer (AC-8).
  - AC-25: `ConfigItem` is the 5-label union and `ArtistCandidate` gains `source`; superseded by AC-10.
  - Non-goal "No `autoPick`" and Decision 17 (labels, not env names) still hold; Decision 17's "taken from the required config" widens to "required, plus optional settings whose absence turns a feature off".
- **PRD 0016 — Web server:** changed. AC-10: each candidate holds exactly `name`, `mbid`, `disambiguation` (when given) **and `source`**; superseded by AC-11. AC-11 (`{ artists: [] }` for no Artist; error mapping), AC-1/AC-2 (config; the MusicBrainz contact is not read yet) and the "unknown `/api` path → `NOT_FOUND`" rule are unchanged. Decision 1's "admin status `present` is always true" no longer holds for "MusicBrainz contact".
- **PRD 0017 — Web admin server:** changed. AC-22: `config` is the 5 labels, the first four `present: true` and "MusicBrainz contact" `present: false`; superseded by AC-12. Its non-goal "No contract change" stays true for 0017 itself. Everything else unchanged.
- **PRD 0018 — Web client:** behaviour unchanged. AC-47 and AC-49 now apply to candidates with `source` (AC-13). AC-6 ("typing sends no request"), AC-9 (candidate list shows name and disambiguation) and AC-11 hold until Slice 24.
- **PRD 0019 — Admin page:** behaviour unchanged. AC-10 shows each config entry as given, so "MusicBrainz contact missing" appears without a code change. Its examples and Decision 11 ("the server always sends four") now read five.
- **PRD 0020 — Remove the CLI:** unchanged.
- **PRDs 0001–0014:** unchanged. The core's Artist candidate gains `source` in Slice 21, not here; auto-pick (PRD 0005, PRD 0012) stays a core rule.

### Tests superseded by this PRD

Each change below only adds `source: "setlistfm"` to candidates, the 11th route, the three limits, or the "MusicBrainz contact" label; it is listed in the PR for approval.

- `test/web/shared/constants.test.ts` — 11 route keys, the full `LIMITS` object, the 5 config labels (PRD 0015 AC-1, AC-2).
- `test/web/shared/types.test.ts` — `ConfigItem` union, `ArtistCandidate` exact type, `{ name, mbid }` no longer extends `ArtistCandidate` (PRD 0015 AC-25).
- `test/web/shared/artists.test.ts` — candidates gain `source` (PRD 0015 AC-4/AC-5).
- `test/web/shared/fixtures/contract-values.ts` — the Genesis answer's candidates gain `source` (used by `strictness.test.ts`; that file's cases stay as they are).
- `test/web/server/fixtures/setlists.ts` — `genesisAnswer` and `arcticMonkeysAnswer` gain `source` (used by `artists.test.ts`, PRD 0016 AC-10).
- `test/web/server/not-connected.test.ts` — the Pearl Jam candidates gain `source`.
- `test/web/server/admin-status.test.ts` — the expected `config` is the 5 labels with "MusicBrainz contact" `present: false` (PRD 0017 AC-22).
- `test/web/client/fixtures/values.ts` — candidate answers gain `source` (they are parsed by the contract).
- `test/web/client/api/http-api.test.ts` — the Sigur Rós answer gains `source` (PRD 0018 AC-47).

Client admin tests and fixtures (`admin.test.tsx`, `admin-a11y.test.tsx`, `api/admin-http-api.test.ts`, `fixtures/admin-values.ts`) stay unchanged: their four-entry lists still pass the contract (AC-9).

## Shared-file requests

For the orchestrator:

- **CLAUDE.md:** under `src/web/shared/`, add "Artist suggestions route; candidate `source`". No other change.
- **GLOSSARY.md, package.json, lockfile, configs, `src/core/index.ts`, docs/PLAN.md:** none.

## Glossary terms used

- **Artist** — as defined in GLOSSARY.md.
- **Visitor** — as defined in GLOSSARY.md.
- **Host Account** — as defined in GLOSSARY.md.
- **Setlist** — as defined in GLOSSARY.md.

"Artist suggestion" is a glossary term (added by Slice 21); "Artist candidate" and "source" are PRD-local words defined above.

## Decisions

1. **One shape for candidates and suggestions** (`artistSuggestionSchema` is the candidate schema), so the client renders both lists from one type and `source` means the same in both.
2. **`source` is required, not optional,** so a server that forgets it fails its own contract checks instead of the client guessing setlist.fm.
3. **The suggestions query reuses the key `name`** and `artistNameMaxLength`, with its own minimum of 2 so "U2" and "MØ" get suggestions. Length counts the characters of the trimmed string as JavaScript does (both examples are 2).
4. **No extra on/off field for the MusicBrainz fallback** (the brief's open question). `{ "name": "MusicBrainz contact", "present": false }` already says the fallback is off, and a second field would only repeat it.
5. **The server reports "MusicBrainz contact" `present: false` until Slice 23 reads the setting.** That is true on this branch: no MusicBrainz request can be made.
6. **The server sets `source: "setlistfm"` on this branch** (all candidates come from setlist.fm); once Slice 21's core gives `source`, the server passes it through unchanged, and AC-11 holds both ways.
7. **The config list has no fixed length in the contract** (as in PRD 0015), so a server listing fewer labels still parses; the server tests pin the 5.

## Open questions

- **Glossary:** resolved — "Artist suggestion" goes into GLOSSARY.md, added by Slice 21, which merges first (Slices 21, 23 and 24 all use the word).
