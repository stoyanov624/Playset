# PRD 0023 — Serve Artist suggestions

Status: Implemented
Slice: 23
Depends on: 0021, 0022
Module: src/web/server

## Problem

The core can suggest **Artists** for a name typed so far, with MusicBrainz as setlist.fm's typo fallback (PRD 0021), and the web contract describes the suggestions route, its query and its answer (PRD 0022). But the server doesn't answer `GET /api/artist-suggestions` yet (an unknown `/api` path, `NOT_FOUND`). It also never turns the MusicBrainz fallback on: it builds the core's services without a MusicBrainz contact, so a misspelt name ("radiohed") still gives "No Artist found" on Search, and `/admin` always shows "MusicBrainz contact" as missing, whatever the env holds.

Suggestions mean many small requests per **Visitor** (one per pause in typing). setlist.fm (≤ 2 requests per second, shared by every Visitor) and MusicBrainz (about 1 request per second per server address, shared) must not be flooded. MusicBrainz also needs the operator's contact in its User-Agent.

## Goal

`GET /api/artist-suggestions` answers each **Artist suggestion** list from a server-wide cache or from the core's suggest-Artists step, behind a per-address limit. The MusicBrainz fallback is on (for suggestions and for Search) only when the operator set a valid contact, and `/admin` says whether it is set.

## Non-goals

- **No contract change.** The route, `artistSuggestionsQuerySchema`, `artistSuggestionsResponseSchema`, `artistSuggestionSchema`, the error codes, `LIMITS` and `CONFIG_ITEMS` of PRD 0022 are used exactly as they are. The core's `fallback` value is never sent.
- **No client change.** The client doesn't call the suggestions route yet (Slice 24). Typing in the Artist field still sends no request (PRD 0018 AC-6).
- **No change to the limits, cache or error mapping of Search (`/api/artists`), the Setlist list, the preview or create/update.** Search is not limited per address and is not cached by the suggestion cache.
- **No persistence of the cache.** It lives in memory, one per app; a restart empties it. Suggestions never touch SQLite and are never usage events.
- **No domain rule in the server.** Which source to ask, the 3-character MusicBrainz minimum, the score cut, de-duplication, the 8-suggestion cap and "never auto-pick a MusicBrainz candidate" stay in core (PRD 0021). The server checks input, limits, caches, calls the step and shapes the answer.
- **No new error code.** MusicBrainz trouble (busy, timeout, no contact) is never an error.
- **No admin page change** beyond the "MusicBrainz contact" entry reporting its real presence. No counter of suggestions or cache hits on `/admin`.
- **No change to the core.** In particular the MusicBrainz throttle, hold-back and timeout stay as PRD 0021 sets them.
- **No new glossary term.**

## User stories

- As a Visitor, I want Artists suggested while I type, quickly, so that I find the Artist without knowing setlist.fm's spelling.
- As a Visitor who misspells an Artist and presses Search, I want MusicBrainz's close matches listed, so that I don't hit "No Artist found" for a typo.
- As the Host Account's admin, I want suggestions cached and limited per address, so that typing Visitors can't get Playset blocked by setlist.fm or MusicBrainz.
- As the person who runs Playset, I want to set my own contact for MusicBrainz (never one in the repository), to see at startup and on `/admin` whether it is set, and to have a bad value stop startup.

## Words used in this PRD

PRD 0016's PRD-local words keep their meanings ("Visitor address", "window", "catalogue", "answers E-n"), as do PRD 0021's ("typed name", "fallback", "busy") and PRD 0022's ("Artist candidate", "source"). These are added; none is a glossary term:

- **Suggestions request**: a `GET /api/artist-suggestions` whose query the contract accepts.
- **Cache key**: the name of a suggestions request after the contract's trimming, then Unicode NFKC normalisation, then lower-casing, then every run of whitespace (spaces, tabs, newlines) collapsed to one space.
- **Suggestion cache**: the server's in-memory store of suggestions answers by cache key, one per app.
- **Fresh**: a cache entry whose age (by the app's injected clock) is under its lifetime: 60 minutes, or 60 seconds for an answer the core gave with `fallback: "unavailable"`.
- **Core call**: one call of the core's suggest-Artists step.
- **MusicBrainz contact**: the value of `PLAYSET_MUSICBRAINZ_CONTACT` after trimming, when it is not blank.

## How the server is put together (for tests)

Everything of PRDs 0016 and 0017 stays. `createApp` takes no new dep: the suggestion cache, its in-flight calls and the suggestions windows belong to the app it built (two apps share nothing). The suggestions route uses the `services` dep and the `now`, `logger` and `rateLimitHits` deps as the other routes do.

| Name (server module's entry point) | What it is |
|---|---|
| `readWebConfig(env)` | gains two settings (AC-1, AC-2). Its result gains `suggestLimit` (always) and `musicBrainzContact` (only when set; no key otherwise). |
| `musicBrainzOptions(config, logger)` (new) | `{ contact, appVersion }` when the config has a MusicBrainz contact (otherwise `undefined`, after logging the "fallback off" line), `appVersion` being the `version` of Playset's `package.json`; `undefined` otherwise. The entry file passes it as `musicBrainz` to `createRunServices`, and leaves `musicBrainz` out when it is `undefined`. |

Tests that need MusicBrainz build the core's real services with `musicBrainz: { contact: "https://example.org/playset", appVersion: "0.1.0" }` over the routed fake fetch, which then also answers `https://musicbrainz.org/ws/2/artist` (an optional harness setting; every existing harness default is unchanged).

## Error catalogue (added rows)

Rows E-1 to E-27 (PRDs 0016, 0017) are unchanged.

| # | Cause | Code | Status | Message | Hint | Retry-After |
|---|---|---|---|---|---|---|
| E-28 | Suggestions query rejected by the contract | `INVALID_INPUT` | 400 | `Type at least 2 letters to see suggestions.` | — | — |
| E-29 | Per-address suggestions limit | `RATE_LIMITED` | 429 | `Too many suggestions from here in the last hour.` | `Wait a little, or press Search.` | until the oldest counted suggestions request leaves the window |

On the suggestions route, setlist.fm errors map as on Search: rate-limit error → E-14, request error → E-16, anything else → E-25 (PRD 0016 AC-11).

## Acceptance criteria

Unless an AC says otherwise: "answers E-n" means the status, exact error body and (for 429) `Retry-After` of catalogue row E-n; every JSON answer has `Content-Type: application/json`; "a setlist.fm request" or "a MusicBrainz request" is a request the injected fetch receives for that host; time is the app's injected clock.

### Config

- **AC-1** — *Suggestions limit.* Given an env object, when the config is read, then `PLAYSET_SUGGEST_LIMIT` gives `suggestLimit`: default 300 when missing, empty or whitespace-only; otherwise the trimmed value must be a whole number ≥ 1 of digits only. An invalid value adds `PLAYSET_SUGGEST_LIMIT must be a whole number of 1 or more.` to the `WebConfigError` message, placed after every sentence of PRD 0016's table (so after `PLAYSET_TRUST_PROXY`). The message never contains the value.
- **AC-2** — *MusicBrainz contact.* Given an env object, when the config is read, then `PLAYSET_MUSICBRAINZ_CONTACT` is trimmed. Missing, empty or whitespace-only: the config has no `musicBrainzContact` key and no problem is reported. Otherwise it is accepted as `musicBrainzContact` when it has at most 200 characters, no whitespace, no `(` or `)`, and is either an email address (exactly one `@`, at least one character before it, and after it a domain with at least one `.` that neither starts nor ends the domain) or an `https://` link with a non-empty host. Anything else adds `PLAYSET_MUSICBRAINZ_CONTACT must be an email address or an https:// link.` to the message, after the `PLAYSET_SUGGEST_LIMIT` sentence. The message never contains the value. Given the entry file meets this error, it logs the message and exits with code 1 without listening (PRD 0016 AC-2).
- **AC-3** — *Fallback off is said at startup.* Given a config without a MusicBrainz contact, when `musicBrainzOptions(config, logger)` is called (the entry file calls it once at startup), then `logger.info` is called once with exactly `The MusicBrainz fallback is off: PLAYSET_MUSICBRAINZ_CONTACT is not set.` Given a config with one, then no such line is logged, and no log line holds the contact. Building the app (`createApp`) never logs this line.
- **AC-4** — *Services get the contact only when set.* Given a config with a MusicBrainz contact C, when `musicBrainzOptions(config, logger)` is called, then it gives exactly `{ contact: C, appVersion: V }` with V the `version` field of Playset's `package.json`. Given a config without one, it gives `undefined`.

### Admin status

- **AC-5** — Given a valid admin cookie, when `GET /api/admin/status` is asked, then `config` is the 5 contract labels in contract order, the first four `present: true`, and `{ "name": "MusicBrainz contact", "present": P }` last, with P `true` when the config has a MusicBrainz contact and `false` when not. The body passes the contract's admin status schema and holds neither the contact nor `PLAYSET_MUSICBRAINZ_CONTACT`. Everything else of PRD 0017 AC-22 holds.

### Suggestions route — `GET /api/artist-suggestions?name=…`

- **AC-6** — *setlist.fm's suggestions.* Given a suggestions request whose cache key has no fresh entry, when it is handled, then exactly one core call runs with the contract's parsed (trimmed) name, and the app answers 200 `{ "artists": [...] }`: the step's suggestions in its order, each with exactly `name`, `mbid`, `disambiguation` (only when the step gives one) and `source`. There is no other key at the top level (no `fallback`) or in a suggestion. The body passes `artistSuggestionsResponseSchema`.
- **AC-7** — *MusicBrainz's suggestions and empty answers.* Given setlist.fm has no Artist for the name, when a suggestions request is handled, then: with the services' MusicBrainz fallback on and its hits kept, the answer is those suggestions, each `source: "musicbrainz"`; with the fallback off (no MusicBrainz in the services, or a typed name under 3 characters), with MusicBrainz failing in any way (busy, other status, timeout), or with no hit kept, the answer is 200 `{ "artists": [] }`. None of these is an error and none is `NOT_FOUND`.
- **AC-8** — *Invalid query.* Given a query the contract rejects (`name` missing, empty, whitespace-only, 1 character after trimming, over 200 characters after trimming, or given more than once), when it arrives, then the app answers E-28. No core call runs, no request goes to setlist.fm or MusicBrainz, nothing is counted against the address and nothing is cached.
- **AC-9** — *setlist.fm errors.* Given the core call raises the setlist.fm rate-limit error, a setlist.fm request error, or any other error, when the route answers, then it answers E-14, E-16 or E-25 respectively, and logs it as PRD 0016 AC-8 says (warn for E-14, error for E-16 and E-25, secrets redacted). The error is not cached: the next request with the same cache key makes a new core call.
- **AC-10** — *MusicBrainz unavailable is a warning.* Given a core call that gives `fallback: "unavailable"`, when it ends, then `logger.warn` is called exactly once with exactly `MusicBrainz didn't answer; suggestions came from setlist.fm only.` and no details. The line holds no typed name, no Visitor address and no contact. Answers served from the cache log nothing.
- **AC-11** — *Other methods.* Given `POST`, `PUT` or `DELETE` on `/api/artist-suggestions`, then the app answers E-10.

### Suggestion cache

- **AC-12** — *Cache hit.* Given a fresh entry for a cache key, when a suggestions request with the same cache key arrives (whatever its letter case, Unicode compatibility form, outer or inner whitespace), then the app answers 200 with exactly the cached body, makes no core call and sends no request to setlist.fm or MusicBrainz. Empty answers (`{ "artists": [] }`) are cached like any other. Reading a fresh entry doesn't change its age.
- **AC-13** — *Lifetime.* Given an entry stored at time t from a core call whose `fallback` was not `"unavailable"`, then it is fresh until t + 3 600 000 ms (exclusive); a request at or after that makes a new core call, whose answer replaces the entry. Given an entry from a core call whose `fallback` was `"unavailable"`, then it is fresh until t + 60 000 ms (exclusive). An entry's time t is when its core call ended.
- **AC-14** — *Size.* Given the cache holds 1000 entries, when a core call for a new cache key ends, then the least recently used entry is dropped, so at most 1000 entries are held. "Used" means stored or answered from (a cache hit). An entry that is no longer fresh is never answered from, whatever its place.
- **AC-15** — *Shared calls.* Given a core call is running for a cache key, when another suggestions request with the same cache key arrives, then it makes no second core call: it waits for the running one and gets the same 200 body, or the same catalogue error. Each request is still counted against its own address (AC-17). Requests with other cache keys run their own core calls.
- **AC-16** — *Visitor left.* Given a running core call, when every request waiting on it has closed its connection, then the call's cancel signal aborts: no further request is sent to setlist.fm or MusicBrainz for it, no entry is stored, nothing is logged as a warning or error, and a later request with the same cache key makes a new core call. Given at least one waiting request is still open, the call runs on and that request gets its answer.

### Per-address limit

- **AC-17** — *Suggestions limit.* Given a Visitor address with `PLAYSET_SUGGEST_LIMIT` suggestions requests counted in the window, when it sends another suggestions request, then the app answers E-29 with `Retry-After` = the whole seconds (rounded up, at least 1) until the oldest counted one is 60 minutes old. Every suggestions request that passes the query check and the limit counts once for its address at the moment it arrives, whether it is then answered from the cache, shares a running call, gets an error or is closed. Over-limit and rejected (E-28) requests count nothing. Other addresses are not affected. The rate-limit hit counter for today rises by 1 per E-29 answer (PRD 0016 AC-32), so `/admin` shows it in `rateLimitHitsToday`.
- **AC-18** — *Separate from the other limits.* Given an address at its suggestions limit, when it asks for Search, the Setlist list, a Setlist link, a Setlist status, a preview or a create/update, then each behaves as PRDs 0016 and 0017 say (the suggestions limit doesn't apply). Given an address at its preview or create/update limit, then its suggestions requests are not affected. The suggestions windows live in memory only: a new app starts with none.

### Privacy and safety

- **AC-19** — Given any sequence of suggestions requests, then no usage event is recorded, nothing is written to the SQLite store, and no Visitor address appears in any log line. Every suggestions answer meets PRD 0016 AC-3 (headers, `Cache-Control: no-store`) and AC-7: no body or header holds the setlist.fm key, a Spotify secret, the cookie secret, the Host Account id, the MusicBrainz contact, an env name, an upstream status or body, a MusicBrainz `score` or a stack trace.

### Search — `GET /api/artists?name=…`

- **AC-20** — *MusicBrainz candidates on Search.* Given setlist.fm finds no Artist for the name and the find-Artists step gives MusicBrainz candidates, when Search is asked, then the app answers 200 `{ "artists": [...] }` with them in the step's order, each exactly `name`, `mbid`, `disambiguation` (when given) and `source: "musicbrainz"`, and no `autoPick` key, even when a candidate's name is an exact match for the typed name. Given the fallback is off, fails or keeps no hit (the step's "Artist not found"), then the answer is 200 `{ "artists": [] }` as before (PRD 0016 AC-11). Search's other behaviour (no per-address limit, error mapping E-1, E-14, E-16, E-25) is unchanged.
- **AC-21** — *Search and suggestions don't share answers.* Given a cached suggestions answer for a cache key, when Search is asked for the same name, then the find-Artists step runs and setlist.fm is asked (no answer from the suggestion cache). Given Search was asked for a name, when a suggestions request for the same name arrives, then it makes its own core call (Search stores nothing in the suggestion cache). Search requests count nothing against the suggestions limit.

### Setlist list for an Artist only MusicBrainz knows

- **AC-22** — Given an mbid setlist.fm doesn't know (it answers 404 to the Artist's setlists), when `GET /api/artists/:mbid/setlists` is asked, then the app answers 200 `{ "artist": { "mbid": <lower-case mbid> }, "setlists": [], "hasMore": false }`, never `NOT_FOUND`, and nothing is logged as a warning or error.

## Examples

Unless stated otherwise: PRD 0016's example env (the four required values, `PLAYSET_TRUST_PROXY=1`), plus `PLAYSET_MUSICBRAINZ_CONTACT=https://example.org/playset` where MusicBrainz is used; app clock starts at `T0 = 2026-11-28T14:30:00.000Z`; Visitor addresses A `203.0.113.7`, B `198.51.100.4`; core services built over the routed fake fetch, with `musicBrainz: { contact: "https://example.org/playset", appVersion: "0.1.0" }` when MusicBrainz is used; setlist.fm answers 404 to any Artist search it has no payload for.

### C1 — Config (AC-1, AC-2)

| Env (besides the required four) | Result |
|---|---|
| none | `suggestLimit: 300`, no `musicBrainzContact` key; the rest as PRD 0016 X1 |
| `PLAYSET_SUGGEST_LIMIT=50` | `suggestLimit: 50` |
| `PLAYSET_SUGGEST_LIMIT=" 1 "` | `suggestLimit: 1` |
| `PLAYSET_SUGGEST_LIMIT=""`, `"   "` | `suggestLimit: 300` |
| `PLAYSET_MUSICBRAINZ_CONTACT=ops@example.org` | `musicBrainzContact: "ops@example.org"` |
| `PLAYSET_MUSICBRAINZ_CONTACT=" https://example.org/playset "` | `musicBrainzContact: "https://example.org/playset"` |
| `PLAYSET_MUSICBRAINZ_CONTACT=""`, `"  "` | no `musicBrainzContact` key, no error |

`readWebConfig({ ...required })` →

```json
{ "setlistFmApiKey": "sfm-test-key-0f3c9a", "spotifyClientId": "3f9c2a7e5b1d4c8fa6e0b2d4c6a8e1f3",
  "hostSpotifyId": "31abcxyzhost", "cookieSecret": "test-cookie-secret-7d1f0c9b2e8a4f6d5c3b1a09",
  "port": 3000, "dataFile": "./data/playset.db", "previewLimit": 30, "createLimit": 10,
  "dailyLimit": 200, "trustProxy": false, "suggestLimit": 300 }
```

| Bad value | Sentence |
|---|---|
| `PLAYSET_SUGGEST_LIMIT=0`, `-5`, `1.5`, `300/h`, `+3`, `ten` | `PLAYSET_SUGGEST_LIMIT must be a whole number of 1 or more.` |
| `PLAYSET_MUSICBRAINZ_CONTACT=` `ops`, `ops@example`, `@example.org`, `ops@@example.org`, `ops@.example.org`, `ops@example.org.`, `ops at example.org`, `Ops (ops@example.org)`, `http://example.org/playset`, `https://`, `ftp://example.org`, `mailto:ops@example.org`, `https://example.org/` + 190 × `a` (over 200 characters) | `PLAYSET_MUSICBRAINZ_CONTACT must be an email address or an https:// link.` |

With `PLAYSET_TRUST_PROXY=yes`, `PLAYSET_SUGGEST_LIMIT=0` and `PLAYSET_MUSICBRAINZ_CONTACT=Ops (ops@example.org)`: `Playset can't start: PLAYSET_TRUST_PROXY must be 0 or 1. PLAYSET_SUGGEST_LIMIT must be a whole number of 1 or more. PLAYSET_MUSICBRAINZ_CONTACT must be an email address or an https:// link.` The message contains neither `ops@example.org` nor `Ops (`.

### C2 — Startup line and services options (AC-3, AC-4)

- Config without contact → `musicBrainzOptions(config, logger)` logs `logger.info("The MusicBrainz fallback is off: PLAYSET_MUSICBRAINZ_CONTACT is not set.")` once and gives `undefined`; `createApp` logs no such line.
- Config with `ops@example.org` → no such line; no log line contains `ops@example.org`; `musicBrainzOptions(config, logger)` → `{ contact: "ops@example.org", appVersion: <package.json "version">, e.g. "0.1.0" }`.

### C3 — Admin status (AC-5)

| Env | `config` in the status |
|---|---|
| `PLAYSET_MUSICBRAINZ_CONTACT=ops@example.org` | `[{"name":"setlist.fm API key","present":true},{"name":"Spotify client id","present":true},{"name":"Host Account id","present":true},{"name":"Cookie secret","present":true},{"name":"MusicBrainz contact","present":true}]`; the body has no `ops@example.org` |
| not set, `""` or `"   "` | the same list with `"MusicBrainz contact"` `"present": false` |

### S1 — setlist.fm suggestions (AC-6)

setlist.fm `GET /search/artists?artistName=Genesis&sort=relevance&p=1` answers PRD 0016 X4's Genesis payload. `GET /api/artist-suggestions?name=%20Genesis%20` → 200:

```json
{ "artists": [
  { "name": "Genesis", "mbid": "8e3fcd7d-bda1-4ca0-b987-b8528d2ee74e", "disambiguation": "English rock band", "source": "setlistfm" },
  { "name": "Genesis", "mbid": "2f4b1c6e-0d3a-4e5b-8c7d-9e0f1a2b3c4d", "disambiguation": "US psychedelic rock band", "source": "setlistfm" },
  { "name": "Genesis Owusu", "mbid": "4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d", "source": "setlistfm" }
] }
```

1 setlist.fm request (`artistName=Genesis`), 0 MusicBrainz requests. No `fallback`, `autoPick` or `score` text in the body. `Arctic Monkeys` (PRD 0022 S8 payload): the 3 candidates, Arctic Monkeys without `disambiguation`, no `autoPick`.

### S2 — MusicBrainz and empty answers (AC-7, AC-10)

| Name | setlist.fm | MusicBrainz | Answer | Log |
|---|---|---|---|---|
| `radiohed` | 404 | 200, PRD 0021 B1's body | `{"artists":[{"name":"Radiohead","mbid":"a74b1b7f-71a5-4011-9441-d0b5e4122711","source":"musicbrainz"},{"name":"Yannis RockRadioHermes","mbid":"3f1d2c4b-5a6e-4f70-8a9b-0c1d2e3f4a5b","source":"musicbrainz"},{"name":"radiohead 3","mbid":"7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b","disambiguation":"Radiohead tribute band","source":"musicbrainz"}]}` | none |
| `radiohed` | 404 | 503 `retry-after: 1` | `{"artists":[]}` | warn once: `MusicBrainz didn't answer; suggestions came from setlist.fm only.` |
| `radiohed` | 404 | 500, or fetch rejects `ECONNRESET` | `{"artists":[]}` | the same warn once |
| `radiohed` | 404 | services built without `musicBrainz` | `{"artists":[]}`, 0 MusicBrainz requests | none |
| `xq` | 404 | (2 characters, not asked) | `{"artists":[]}` | none |
| `Xyzzq Nonexistent` | 200 `{"type":"artists","itemsPerPage":30,"page":1,"total":0,"artist":[]}` | 200 `{"artists":[]}` | `{"artists":[]}` | none |

Every answer is 200 and passes the contract.

### S3 — Invalid query and other methods (AC-8, AC-11)

| Request | Answer |
|---|---|
| `GET /api/artist-suggestions` | 400 `{"error":{"code":"INVALID_INPUT","message":"Type at least 2 letters to see suggestions."}}` |
| `?name=`, `?name=%20%20`, `?name=A`, `?name=%20A%20`, `?name=` + 201 × `A`, `?name=Radiohead&name=Muse` | same |
| `POST /api/artist-suggestions?name=Genesis`, `DELETE …` | 404 `{"error":{"code":"NOT_FOUND","message":"There's nothing here."}}` |

Each row: 0 setlist.fm and MusicBrainz requests; with `PLAYSET_SUGGEST_LIMIT=1`, a valid `?name=Genesis` from the same address afterwards still answers 200.

`?name=U2` and `?name=M%C3%98` (MØ) parse: each makes one core call.

### S4 — setlist.fm errors (AC-9)

| setlist.fm answer for `artistName=Genesis` | Answer |
|---|---|
| 429 four times (the core's retries run out) | 429, `Retry-After: 60`, `{"error":{"code":"RATE_LIMITED","message":"setlist.fm is busy right now.","hint":"Try again in a minute."}}`; `logger.warn` once |
| 500 | 502 `{"error":{"code":"UPSTREAM_UNAVAILABLE","message":"setlist.fm isn't answering right now.","hint":"Try again in a minute."}}`; `logger.error` once |
| fetch rejects (network) | 502, same |
| services without a setlist.fm key (missing-key error) | 500 E-25; `logger.error` once |

After the 500, setlist.fm answers the Genesis payload: the next `?name=Genesis` makes a new setlist.fm request and answers S1's body.

### K1 — Cache hits and keys (AC-12)

Request 1: `?name=Arctic%20Monkeys` at T0 → S1's Arctic Monkeys body, 1 setlist.fm request. Then, at T0 + 10 min, each of these answers the same body with no new request (setlist.fm or MusicBrainz):

| `name` sent | Cache key |
|---|---|
| `arctic monkeys` | `arctic monkeys` |
| `  ARCTIC   MONKEYS ` | `arctic monkeys` |
| `Arctic\tMonkeys` (tab) | `arctic monkeys` |
| `Ａｒｃｔｉｃ Ｍｏｎｋｅｙｓ` (full-width letters) | `arctic monkeys` |

`?name=Arctic%20Monkey` (no `s`) is another cache key: 1 new setlist.fm request.

Empty answers: `?name=xq` at T0 → `{"artists":[]}`, 1 setlist.fm request; again at T0 + 5 min → same body, 0 requests.

### K2 — Lifetime (AC-13)

| Clock | Request | setlist.fm / MusicBrainz requests | Answer |
|---|---|---|---|
| T0 | `Genesis` | 1 / 0 | S1 |
| T0 + 59:59.999 | `genesis` | 0 / 0 | S1 (cached) |
| T0 + 60:00.000 | `Genesis` (setlist.fm now answers only Genesis Owusu) | 1 / 0 | only Genesis Owusu; the entry is replaced |
| T0 | `radiohed`, MusicBrainz 503 | 1 / 1 | `[]`, warn |
| T0 + 59.999 s | `radiohed` | 0 / 0 | `[]` (cached, no warn) |
| T0 + 60 s | `radiohed`, MusicBrainz now 200 (B1) | 1 / 1 | B1's three suggestions |
| T0 | `xq` | 1 / 0 | `[]` (fallback off: cached 60 minutes) |
| T0 + 30 min | `xq` | 0 / 0 | `[]` |

The core's MusicBrainz throttle and hold-back run on the core's own clock and sleep, separate from the app clock; tests advance both where needed.

### K3 — Size (AC-14)

Names `name-0001` … `name-1000` (setlist.fm 404 each, MusicBrainz off): 1000 core calls, 1000 entries. Then `name-0001` again → cache hit (0 requests), making it the most recently used. Then `name-1001` → core call; `name-0002` (least recently used) is dropped. Then `name-0002` → a new setlist.fm request; `name-0001` → still a hit (0 requests).

### K4 — Shared calls (AC-15)

The fake setlist.fm search for `artistName=Genesis` waits until the test releases it. A sends `?name=Genesis`; while it waits, B sends `?name=genesis%20` and A sends `?name=GENESIS`. On release: 1 setlist.fm request in total; the three answers are S1's body. A has 2 counted, B 1. With the release answering 500 instead: all three get E-16, `logger.error` once, nothing cached.

### K5 — Visitor left (AC-16)

The fake setlist.fm search for `artistName=radiohed` waits and rejects when its request signal aborts.

| Situation | Outcome |
|---|---|
| A asks `radiohed`, then closes the connection | the setlist.fm request's signal is aborted; 0 MusicBrainz requests; no `logger.warn` or `logger.error`; A has 1 counted; a new `?name=radiohed` makes a new setlist.fm request |
| A and B ask `radiohed`; A closes; the search is released with 404 and MusicBrainz answers B1 | B gets B1's three suggestions; the entry is stored |

### L1 — Per-address limit (AC-17, AC-18)

`PLAYSET_SUGGEST_LIMIT=3`. setlist.fm answers Genesis and Arctic Monkeys.

| Clock | Address | Request | Answer | Counted for A |
|---|---|---|---|---|
| 14:00:00 | A | `Genesis` | 200, S1 | 1 |
| 14:10:00 | A | `Genesis` (cached) | 200 | 2 |
| 14:20:00 | A | `A` (one letter) | 400 E-28 | 2 |
| 14:20:00 | A | `Arctic Monkeys` | 200 | 3 |
| 14:30:00 | A | `Genesis` (cached) | 429, `Retry-After: 1800`, `{"error":{"code":"RATE_LIMITED","message":"Too many suggestions from here in the last hour.","hint":"Wait a little, or press Search."}}` | 3 |
| 14:30:00 | B | `Genesis` | 200 (cached) | B: 1 |
| 14:30:00 | A | `GET /api/artists?name=Genesis` | 200 (Search, not limited) | 3 |
| 14:30:00 | A | preview of Madrid `73a1b2c5` | stream, as PRD 0016 X9 | 3 |
| 15:00:01 | A | `Genesis` | 200 (the 14:00:00 one left the window) | 3 |

The rate-limit hit counter for `2026-11-28` is 1 after this table, and the admin status shows `rateLimitHitsToday: 1`. Clock 14:00:00 means `2026-11-28T14:00:00.000Z`.

With `PLAYSET_PREVIEW_LIMIT=1` and A's preview limit reached, A's suggestions still answer 200.

### P1 — Privacy (AC-19)

After every example above: the usage events are empty (no `created`, `updated` or `opened`); with the SQLite store on `:memory:`, its tables hold the same rows as before the suggestions requests; no log line contains `203.0.113.7`, `198.51.100.4` or `https://example.org/playset`. No answer body or header contains `sfm-test-key-0f3c9a`, `3f9c2a7e5b1d4c8fa6e0b2d4c6a8e1f3`, `test-cookie-secret-7d1f0c9b2e8a4f6d5c3b1a09`, `31abcxyzhost`, `BQDhost-test-token`, `PLAYSET_`, `example.org/playset`, `score`, `MusicBrainz web server` or `at Object.`. Every suggestions answer carries the headers of PRD 0016 AC-3, `Cache-Control: no-store` included.

### A1 — Search with MusicBrainz (AC-20, AC-21)

| Request | setlist.fm | MusicBrainz | Answer |
|---|---|---|---|
| `GET /api/artists?name=radiohed` | 404 | B1 | 200 with B1's three as `source: "musicbrainz"`, no `autoPick` |
| `GET /api/artists?name=radiohead` | 404 | only Radiohead, score 100 | 200 `{"artists":[{"name":"Radiohead","mbid":"a74b1b7f-71a5-4011-9441-d0b5e4122711","source":"musicbrainz"}]}`; body has no `autoPick` |
| `GET /api/artists?name=radiohed` | 404 | 503 | 200 `{"artists":[]}` |
| `GET /api/artists?name=radiohed` | 404 | services without `musicBrainz` | 200 `{"artists":[]}`, 0 MusicBrainz requests |
| `GET /api/artists?name=Genesis` | Genesis payload | — | PRD 0022 S8's Genesis answer, 0 MusicBrainz requests |

Sharing: `?name=Genesis` on the suggestions route at T0 (1 setlist.fm request), then `GET /api/artists?name=Genesis` → a second setlist.fm request. Then `GET /api/artists?name=Muse` (setlist.fm answers Muse), then `GET /api/artist-suggestions?name=Muse` → a new setlist.fm request. With `PLAYSET_SUGGEST_LIMIT=1`, 5 Searches from A, then one suggestions request from A → 200.

### M1 — Setlist list for a MusicBrainz-only Artist (AC-22)

`GET /api/artists/7E2A9C10-4B3D-4E5F-9A6B-1C2D3E4F5A6B/setlists` with setlist.fm answering 404 `{"code":404,"status":"Not Found","message":"not found"}` to `/artist/7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b/setlists?p=1` → 200 `{"artist":{"mbid":"7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b"},"setlists":[],"hasMore":false}`; `logger.warn` and `logger.error` not called.

### AC coverage

| AC | Examples |
|---|---|
| AC-1 | C1 |
| AC-2 | C1 |
| AC-3 | C2 |
| AC-4 | C2 |
| AC-5 | C3 |
| AC-6 | S1 |
| AC-7 | S2 |
| AC-8 | S3 |
| AC-9 | S4, K4 |
| AC-10 | S2, K2 |
| AC-11 | S3 |
| AC-12 | K1 |
| AC-13 | K2 |
| AC-14 | K3 |
| AC-15 | K4 |
| AC-16 | K5 |
| AC-17 | L1 |
| AC-18 | L1 |
| AC-19 | P1 |
| AC-20 | A1 |
| AC-21 | A1 |
| AC-22 | M1 |

## Manual run check

With a real setlist.fm key and `PLAYSET_MUSICBRAINZ_CONTACT` set to the operator's own address in `.env`: `npm run web`; `curl "http://127.0.0.1:3000/api/artist-suggestions?name=radiohed"` lists Radiohead with `"source":"musicbrainz"`; the same `curl` again answers at once (cached); `curl "http://127.0.0.1:3000/api/artists?name=radiohed"` lists Radiohead too. Without the contact, startup logs `The MusicBrainz fallback is off: PLAYSET_MUSICBRAINZ_CONTACT is not set.` and both answer `{"artists":[]}`. `PLAYSET_MUSICBRAINZ_CONTACT="Ops (ops@example.org)"` stops startup with the AC-2 sentence and exit code 1.

## Changes to earlier PRDs

Every earlier PRD was checked. Those not listed are unchanged.

- **PRD 0015 — Web contract:** unchanged (no contract change). Its "unknown `/api` path" rule now excludes `/api/artist-suggestions`, which PRD 0022 added.
- **PRD 0016 — Web server:**
  - **AC-1, AC-2** (config): the table gains `PLAYSET_SUGGEST_LIMIT` (default 300) and `PLAYSET_MUSICBRAINZ_CONTACT` (optional), after `PLAYSET_TRUST_PROXY`; superseded for those rows by AC-1 and AC-2 here. The config result gains `suggestLimit` (and `musicBrainzContact` when set).
  - **Catalogue:** gains E-28 and E-29. AC-8's "not logged as errors" list gains E-28 and E-29 (E-29 counts as a Playset limit, not an upstream 429).
  - **AC-5** (unknown `/api` path → E-10): `GET /api/artist-suggestions` is now answered; other methods on it still answer E-10 (AC-11 here).
  - **AC-7** (never sent): also the MusicBrainz contact (AC-19 here).
  - **AC-10, AC-11** (Search): the rules hold; candidates may now come from MusicBrainz with `source: "musicbrainz"` (AC-20 here). "Artist not found" → `{ "artists": [] }` unchanged.
  - **AC-12** (Setlist page): unchanged; AC-22 here pins the MusicBrainz-only Artist case.
  - **AC-32** (rate-limit hit counter): Playset limits now also include E-29.
  - **Entry file:** builds the core services with `musicBrainz` from `musicBrainzOptions(config, logger)` when set (AC-4 here).
  - Decision 1 ("admin status `present` is always true"): no longer holds for "MusicBrainz contact" (already noted by PRD 0022); now it reports the real presence.
- **PRD 0017 — Web admin server:** **AC-22** (config entries) — "MusicBrainz contact" reports its real presence; superseded by AC-5 here. **AC-25** (`rateLimitHitsToday`) now also counts E-29 answers. Everything else unchanged.
- **PRD 0018 — Web client:** behaviour unchanged; AC-6 (typing sends no request) holds until Slice 24. AC-11's "No Artist found" screen shows less often once the operator sets a contact (MusicBrainz candidates on Search), as PRD 0021 noted.
- **PRD 0019 — Admin page:** unchanged; it shows "MusicBrainz contact" as present or missing as the server sends it.
- **PRD 0020 — Remove the CLI:** unchanged.
- **PRD 0021 — Artist suggestions in core:** unchanged. Its non-goal "the server keeps calling `createRunServices` without MusicBrainz config" ends here, as planned. Its rules (fallback, auto-pick only for setlist.fm candidates, throttle, hold-back, timeout) are used as they are; the shared MusicBrainz throttle holds because the server builds one services object (PRD 0016 AC-34).
- **PRD 0022 — Artist suggestions contract:** **AC-12** (server reports "MusicBrainz contact" `present: false` whatever the env holds) is superseded by AC-5 here. Its non-goals "No suggestions route on the server", "No MusicBrainz candidates yet" and "No reading of the MusicBrainz contact setting" end here, as planned; its Decision 5 ends. AC-11 (`source` on Search) holds, now with `musicbrainz` too.
- **PRDs 0001–0014:** unchanged.

### Existing tests that change (for the user's approval)

| File | Test | Change |
|---|---|---|
| `test/web/server/artist-candidate-source.test.ts` | `AC-12: with PLAYSET_MUSICBRAINZ_CONTACT set → the 5 labels in contract order, MusicBrainz contact missing last, no env name or value in the body` | expected "MusicBrainz contact" becomes `present: true` (the test name changes to say "present"); the no-env-name and no-value checks stay. The blank-value and no-env tests in the same file are unchanged. The file's header comment is reworded (the contact is now read). |
| `test/web/server/config.test.ts` | `AC-1: only the four required values → …`, `AC-1: every optional value set → those values`, `AC-1: an %s optional value takes its default`, `AC-1: env keys the server doesn't know are ignored` | the shared expected `defaults` object gains `suggestLimit: 300` (no `musicBrainzContact` key). No other assertion changes. |
| `test/web/server/admin-status.test.ts` | none | assertions unchanged (its harness env has no contact, so `present: false` still holds); only the comment above `CONFIG` ("not read yet") is reworded. |
| `test/web/server/fixtures/harness.ts` | — | gains an optional MusicBrainz setting (services built with `musicBrainz`, the fake fetch answering `musicbrainz.org`); defaults unchanged, so no existing test's behaviour changes. |

No other test under `test/` changes. The "every problem at once" config test stays as it is (it sets neither new value).

## Shared-file requests

For the orchestrator (this Slice does not edit shared files):

- **`.env.example`:** add, with comments and no real address:
  ```
  # Suggestions per Visitor address per hour
  # PLAYSET_SUGGEST_LIMIT=300
  # Your email address or https:// link, sent to MusicBrainz in the User-Agent.
  # Without it the MusicBrainz typo fallback (suggestions and Search) is off.
  # PLAYSET_MUSICBRAINZ_CONTACT=
  ```
- **`CLAUDE.md`**, Architecture, `src/web/server/`: add "Artist suggestions route (in-memory cache by normalised name, 1 h TTL / 1 min when MusicBrainz was unavailable, 1000 entries LRU, shared in-flight calls; per-IP suggestions limit); MusicBrainz fallback on only with `PLAYSET_MUSICBRAINZ_CONTACT`".
- **`GLOSSARY.md`, `package.json`, lockfile, `src/core/index.ts`, `docs/PLAN.md`:** none.

## Glossary terms used

- **Artist** — as defined in GLOSSARY.md.
- **Artist suggestion** — as defined in GLOSSARY.md.
- **Visitor** — as defined in GLOSSARY.md.
- **Host Account** — as defined in GLOSSARY.md.
- **Setlist** — as defined in GLOSSARY.md.

"Suggestions request", "cache key", "suggestion cache", "fresh", "core call" and "MusicBrainz contact" are PRD-local words defined above; "fallback", "source", "candidate" and "busy" are PRD 0021/0022 words.

## Decisions

1. **Order of checks:** query (E-28) → per-address limit (E-29) → cache → shared call → core call. A rejected query costs nothing; a cache hit still counts, because the limit guards the server, not only upstream (brief).
2. **Every answer is cached by its `fallback`:** 60 minutes, except `"unavailable"` (60 seconds, so a busy MusicBrainz is retried soon). `"off"` is cached 60 minutes too: the fallback can only turn on with a restart, which empties the cache. Errors and cancelled calls are never cached.
3. **Cache key normalisation** (trim, NFKC, lower case, collapse whitespace) is a server caching rule, not a domain rule: it only decides when two typed names may share an answer. The core still gets the Visitor's trimmed name.
4. **LRU counts hits as use;** a hit doesn't refresh an entry's age, so an answer is never older than its lifetime.
5. **Contact validation is strict** (email or `https://` link, ≤ 200 characters, no whitespace or parentheses) because it sits inside `( … )` in the User-Agent; `http://` and `mailto:` are refused so the operator gets one clear form.
6. **The "fallback off" line is logged by `musicBrainzOptions(config, logger)`**, which the entry file calls once at startup, not by `createApp`: existing tests build the app many times and count or scan its log lines, so a line from `createApp` would change them.
7. **One warn line per unavailable core call,** without the typed name: the log stays free of Visitor input, and cache hits don't repeat it.
8. **E-29's hint points to Search**, which isn't limited per address, so a Visitor over the limit can still find the Artist.
9. **`musicBrainzOptions(config, logger)` is named** so the entry file's wiring (contact only when set, version from `package.json`) is testable without starting the server.

## Open questions

- **setlist.fm daily request cap** (brief's open question): `CLAUDE.md` "External API facts" documents only "≤ 2 req/s; 429 + `Retry-After`" for setlist.fm, no daily cap, so the defaults cannot be sized against one. Recommended: keep 300 suggestions per address per hour and the 1-hour TTL now; if a daily cap is later verified with a real key, revisit the default and the TTL in a follow-up (the limit is already configurable through `PLAYSET_SUGGEST_LIMIT`).
