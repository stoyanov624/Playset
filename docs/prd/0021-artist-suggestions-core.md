# PRD 0021 — Suggest Artists, with MusicBrainz as a typo fallback

Status: Implemented
Slice: 21
Depends on: 0020
Module: src/core/musicbrainz (new), src/core/run (the find-Artists and suggest-Artists steps, `createRunServices`), src/core/http (one policy option); tests in `test/musicbrainz/`, `test/run/`, `test/http/`

## Problem

setlist.fm's **Artist** search finds nothing for many misspellings. A lone mistyped word such as "radiohed" gives no result, so a **Visitor** who can't spell the Artist's name gets "No Artist found". MusicBrainz finds such names when its terms are fuzzy (`radiohed~` → Radiohead), and a MusicBrainz id works as-is as the setlist.fm Artist id (verified, `docs/research/musicbrainz-artist-search.md` §5). The web app also needs a cheap, stateless way to ask "which Artists match what has been typed so far?". Neither exists in core today.

## Goal

The core offers a stateless suggest-Artists step: for a typed (possibly partial) name it gives up to 8 Artists, setlist.fm's when it has any, otherwise MusicBrainz's close matches, each marked with where it came from. The find-Artists step (the Search submit) uses the same fallback when setlist.fm has no Artist for the name, so Search and suggestions never disagree. MusicBrainz trouble never shows as an error.

## Non-goals

- **No web code.** No route, schema, cache, per-IP limit or config reading. The server keeps calling `createRunServices` without MusicBrainz config, so the web app behaves exactly as before this Slice. Passing the contact from config and mapping `source` into the web answers is Slice 0022 (contract, widened) and Slice 0023 (server).
- **No cache in core.** Every call asks again; the server caches (Slice 0023).
- **No merging.** setlist.fm stays first; MusicBrainz results are never mixed with setlist.fm results in one list.
- **No auto-pick from MusicBrainz.** A MusicBrainz result is a fuzzy match, so it is never picked for the Visitor.
- **No `*` prefix variant** of the MusicBrainz query (untested together with `~`).
- **No MusicBrainz aliases, country, type, sort name, tags or other supplementary data** are read or returned (tags are CC BY-NC-SA). No "Names from MusicBrainz" credit (artist data is CC0).
- **No retry of MusicBrainz.** A busy answer (503) is never retried within the call; the Visitor is still typing.
- **No change to setlist.fm or Spotify request rules** (throttle, 429 retries, errors).
- **No change to the Setlist list.** An Artist MusicBrainz knows but setlist.fm doesn't gives an empty Setlist page, as today (PRD 0012 AC-6); showing that plainly is Slice 0024.
- **No contact address in the repository.** The contact is injected config; examples use `https://example.org/playset`.
- **No cancel signal for the find-Artists step.** Only the suggest-Artists step takes one.
- **One new glossary term:** "Artist suggestion" (added to GLOSSARY.md by this Slice).

## User stories

- As a Visitor, I want Artists suggested while I type, so that I pick the right one without knowing setlist.fm's spelling.
- As a Visitor who misspells an Artist ("radiohed"), I want the Search to still find the Artist, so that I don't hit "No Artist found" for a typo.
- As a Visitor, I want a fuzzy match to be shown to me rather than picked for me, so that I'm never taken to the wrong Artist.
- As the person who runs Playset, I want MusicBrainz asked politely (one shared throttle, my contact in the User-Agent, its busy answers honoured), so that Playset is not blocked.

## Acceptance criteria

Words used here: **"the services"** are the services `createRunServices` builds over an injected fetch, sleep and clock (or fakes of them). **"MusicBrainz configured"** means the services were built with a MusicBrainz contact and app version, both non-blank. **"The typed name"** is the input name with leading and trailing whitespace removed and every run of whitespace (spaces, tabs, newlines) collapsed to one space. Its **length** is counted in Unicode characters, spaces included. **"setlist.fm has none"** means setlist.fm's Artist search answered HTTP 404, or HTTP 200 with an empty or missing `artist` list. **"Busy"** means MusicBrainz answered HTTP 503. Time is measured on the injected clock, and waits go through the injected sleep. The only exception is the 3-second timeout (AC-7), which runs on the platform's timers.

### The MusicBrainz client

- **AC-1** — *Request.* Given a MusicBrainz client built with contact C and app version V, when it searches Artists for a typed name, then exactly one `GET` is sent to `https://musicbrainz.org/ws/2/artist`. Its query has exactly the keys `query` (AC-2), `fmt=json` and `limit=8`. Its headers include `User-Agent: Playset/V ( C )` and `Accept: application/json`. No setlist.fm key and no other header carrying a secret is sent.
- **AC-2** — *Query.* Given a typed name, when the `query` value is built, then the name is split on spaces into tokens. In each token, every one of the characters `+ - & | ! ( ) { } [ ] ^ " ~ * ? : \ /` is preceded by a backslash. A `~` is appended to each token that had 4 or more characters before escaping, and shorter tokens stay plain. A token that is exactly `AND`, `OR` or `NOT` (upper case, MusicBrainz's operators) is sent lower case so it is searched as a word, not as an operator (`Hall AND Oates` → `Hall~ and Oates~`, `x NOT y` → `x not y`). The tokens are joined with one space, letter case is kept, and the value is URL-encoded so that a standard query-string decoder gives back exactly that string. A literal `+` is sent as `%2B`, never as a raw `+`.
- **AC-3** — *Reading hits.* Given MusicBrainz answers HTTP 200 with `{ "artists": [...] }`, when the client reads it, then it keeps, in MusicBrainz's order, the hits whose `score` is a number of 70 or more. For each one it returns exactly `name`, `mbid` (MusicBrainz's `id`) and `disambiguation`. `disambiguation` is absent when MusicBrainz gives none, an empty string, only whitespace or a non-string. A hit whose `id` or `name` is missing, empty or not a string, or whose `score` is not a number, is skipped. No other field of a hit (`tags`, `aliases`, `country`, `type`, …) appears in the result. An empty or missing `artists` list, or no hit with a score of 70 or more, gives an empty result (not a failure).
- **AC-4** — *One shared throttle.* Given one set of services, when MusicBrainz requests are made in a row, then each request starts at least 1100 ms after the previous MusicBrainz request started. This holds whether the requests come from the suggest-Artists step, the find-Artists step or both, and from different callers. The first MusicBrainz request is not delayed. setlist.fm requests are spaced by setlist.fm's own throttle (PRD 0005 AC-6) and never wait for MusicBrainz's, nor the other way round.
- **AC-5** — *Busy.* Given MusicBrainz answers busy (HTTP 503), when the client searches, then the search fails at once: exactly one request was sent, nothing was waited for and nothing is retried. The busy answer's `Retry-After` (seconds, whole or decimal; 1 second when it is missing or not a number; at most 60 seconds — a larger value holds back for 60) holds back the **next** MusicBrainz request of the same services. That request starts no earlier than `Retry-After` after the busy answer arrived, and no earlier than the throttle of AC-4 allows.
- **AC-6** — *Other failures.* Given MusicBrainz answers any other non-2xx status (for example 400, 429, 500, 502), or the injected fetch fails with a network error, or the 200 body is not JSON or its `artists` is present but not a list, when the client searches, then the search fails after exactly one request, with no retry and no hold-back. No failure text contains the contact.
- **AC-7** — *Timeout and cancellation.* Given a search that has not finished 3 seconds after it was called (waiting for its turn under AC-4 or AC-5 included), when the 3 seconds pass, then the search fails as timed out. A request still in flight has its signal aborted, a late answer is ignored, and no request is sent after the timeout. Given the caller's cancel signal aborts first (or is already aborted when the search is called), then the search ends at once in the same way, and no request is sent after the abort. When the signal was already aborted at the call, no request is sent at all. A timed-out search does not delay the next search beyond the throttle of AC-4.
- **AC-8** — *Allowed addresses.* Given the MusicBrainz client, when a request would go to a URL that does not start with `https://musicbrainz.org/ws/2/`, then it is refused before anything is sent.

### The request module

- **AC-9** — *A busy status in a request policy.* Given a requester whose policy names a status as "busy" (MusicBrainz's 503), when that status is answered, then the existing typed request error is thrown at once with kind `rate-limited` and that status. Exactly one request was sent, there is no wait and no retry, and the answer's `Retry-After` (default 1 s, decimals honoured, capped at 60 s) delays the start of that requester's next request, on top of its minimum gap. Given a requester whose policy names no busy status (setlist.fm, every Spotify client), then a 503 is the existing `status` error as today, and 429 handling, throttling, secret redaction and URL refusal are unchanged.

### Building the services

- **AC-10** — *Optional MusicBrainz config.* Given `createRunServices` with an optional `musicBrainz: { contact, appVersion }`, when both are non-blank, then the services also offer the MusicBrainz Artist search under AC-1 to AC-8, with one throttle and one hold-back for the whole services object. Given no `musicBrainz`, or a blank contact or app version, then the services have no MusicBrainz member (no key at all), nothing is ever sent to musicbrainz.org, and every MusicBrainz fallback below is off. Building the services sends no request either way.

### The suggest-Artists step

The step takes the services, a name and optional `{ signal }`. It resolves to `{ suggestions, fallback }`, where each suggestion is `{ name, mbid, disambiguation?, source }`, `source` is `"setlistfm"` or `"musicbrainz"`, and `fallback` is `"not-needed"`, `"used"`, `"off"` or `"unavailable"`.

- **AC-11** — *Empty name.* Given a name that is empty or only whitespace, when the step runs, then it resolves to `{ suggestions: [], fallback: "off" }` and sends no request at all.
- **AC-12** — *setlist.fm has Artists.* Given setlist.fm's Artist search for the typed name answers with at least one Artist, when the step runs, then exactly one setlist.fm Artist search is sent (the request of PRD 0012 AC-1) and MusicBrainz is never asked. The suggestions are setlist.fm's candidates in its order:
  - candidates whose mbid is missing or empty are dropped;
  - a candidate whose mbid equals an earlier one's (letter case ignored) is dropped, so the first is kept;
  - the first 8 remaining are kept, each with `source: "setlistfm"`.

  Each suggestion has `disambiguation` only when setlist.fm gives a non-empty one. There is no auto-pick in the result. `fallback` is `"not-needed"`, even if every candidate was dropped.
- **AC-13** — *MusicBrainz fallback used.* Given setlist.fm has none, the typed name's length is 3 or more, and MusicBrainz is configured, when the step runs, then after the setlist.fm search exactly one MusicBrainz search is sent for the typed name (AC-1, AC-2). The suggestions are its kept hits (AC-3) in MusicBrainz's order. A hit whose mbid equals an earlier one's (letter case ignored) is dropped, at most 8 are kept, and each has `source: "musicbrainz"`. `fallback` is `"used"`, also when no hit is kept (`suggestions: []`).
- **AC-14** — *Fallback off.* Given setlist.fm has none, and the typed name is shorter than 3 characters or MusicBrainz is not configured, when the step runs, then it resolves to `{ suggestions: [], fallback: "off" }` and nothing is sent to MusicBrainz.
- **AC-15** — *MusicBrainz unavailable.* Given the fallback of AC-13 is tried and the MusicBrainz search fails in any way (busy, other status, network error, unexpected body, timeout; AC-5 to AC-7), when the step runs, then it resolves to `{ suggestions: [], fallback: "unavailable" }` and raises no error. A busy answer still holds back the next MusicBrainz request (AC-5).
- **AC-16** — *setlist.fm failures pass through.* Given setlist.fm's Artist search fails with anything other than "has none" (missing setlist.fm key, setlist.fm rate-limit error after its retries, setlist.fm request error), when the step runs, then that existing error is raised unchanged and MusicBrainz is not asked.
- **AC-17** — *Cancellation.* Given the cancel signal is already aborted when the step is called, when it runs, then no request is sent and it rejects with the existing "run cancelled" error. Given the signal aborts while the setlist.fm search or the MusicBrainz search is in flight, or while a MusicBrainz request waits for its turn, then the step rejects promptly with the same error (not `"unavailable"`). No further request is sent, and a late answer is ignored. Given no signal, the step runs to the end.

### The find-Artists step (Search)

- **AC-18** — *setlist.fm has Artists: unchanged, plus `source`.* Given setlist.fm's Artist search answers with at least one Artist, when the find-Artists step runs, then the requests, the candidate list (first 10 in setlist.fm's order) and `autoPick` are exactly as before (PRD 0012 AC-1, AC-2; PRD 0020 AC-1 to AC-3). The only change is that every candidate, and `autoPick` when present, also carries `source: "setlistfm"`. MusicBrainz is never asked.
- **AC-19** — *MusicBrainz fallback on Search.* Given setlist.fm has none, the typed name's length is 3 or more, MusicBrainz is configured and its search succeeds with at least one kept hit, when the find-Artists step runs, then the candidates are exactly the suggestions the suggest-Artists step gives for that name under AC-13: same order, same de-duplication, at most 8, each with `source: "musicbrainz"`. There is never an `autoPick`, even when one hit's name is an exact normalised match for the typed name (PRD 0020 AC-1). The same throttle and hold-back are shared with the suggest-Artists step (AC-4, AC-5).
- **AC-20** — *No Artist found, as today.* Given setlist.fm has none, and the fallback is off (name shorter than 3 characters, MusicBrainz not configured), fails in any way (AC-5 to AC-7), or keeps no hit, when the find-Artists step runs, then the existing "Artist not found" error naming the typed name is raised, as PRD 0012 AC-3 does today. No new error appears. Given an empty or whitespace-only name, the same error is raised and no request is sent. Given setlist.fm fails otherwise, its existing error passes through unchanged and MusicBrainz is not asked.

### Nothing else changes

- **AC-21** — *Existing services and fakes still fit.* Given fake services written before this Slice (with no MusicBrainz member) and the real services built without `musicBrainz`, when the suggest-Artists and find-Artists steps run, then the fallback is off and the steps behave as AC-14 and AC-20 describe. The setlist.fm Artist search service keeps its existing shape (no `source`), so existing fakes of it stay valid unchanged. Every existing test passes, except the expected values listed under "Existing tests".
- **AC-22** — *Core entry point.* Given `src/core/index.ts`, then it exports, in addition to PRD 0020 AC-11's names, exactly the value `suggestArtists` and the types `ArtistSuggestion` and `SuggestArtistsResult`, and nothing else new. The MusicBrainz client is reached only through `createRunServices`.

## Examples

Unless stated otherwise: setlist.fm key `sfm-test-key-0f3c9a`; MusicBrainz config `{ contact: "https://example.org/playset", appVersion: "0.1.0" }`; clock starts at `T0 = 1795716000000` and only moves through the injected sleep. Recorded MusicBrainz bodies go under `test/musicbrainz/fixtures/` (`search-radiohed.json`, `search-arctic-monky.json`, `search-acdc.json`), trimmed to the fields shown plus the noise fields `type`, `country`, `sort-name`, `tags` and `aliases` (present so AC-3 can check they are never read).

### Q1 — Query strings (AC-2)

| Typed name (input) | Decoded `query` |
|---|---|
| `radiohed` | `radiohed~` |
| `arctic monky` | `arctic~ monky~` |
| `  Arctic   Monky ` | `Arctic~ Monky~` |
| `AC/DC` | `AC\/DC~` |
| `ac/dc` | `ac\/dc~` |
| `U2 live` | `U2 live~` |
| `the national` | `the national~` |
| `Florence + the Machine` | `Florence~ \+ the Machine~` |
| `Simon & Garfunkel` | `Simon~ \& Garfunkel~` |
| `Guns N' Roses` | `Guns~ N' Roses~` |
| `blink-182` | `blink\-182~` |
| `Sunn O)))` | `Sunn~ O\)\)\)~` |
| `Panic! at the Disco` | `Panic\!~ at the Disco~` |
| `sigur rós` | `sigur~ rós` (`rós` has 3 characters and stays plain) |
| `Beyoncé` | `Beyoncé~` |

Encoded URL for `radiohed`: `https://musicbrainz.org/ws/2/artist?query=radiohed~&fmt=json&limit=8`. For `Florence + the Machine`, the raw `query` contains `%5C%2B` (never a raw `+` for the escaped plus); tests compare the decoded value and the exact key set `{query, fmt, limit}`.

### H1 — Request headers (AC-1)

```
GET https://musicbrainz.org/ws/2/artist?query=radiohed~&fmt=json&limit=8
User-Agent: Playset/0.1.0 ( https://example.org/playset )
Accept: application/json
```

With `{ contact: "mailto-free@example.org", appVersion: "1.4.2" }`: `User-Agent: Playset/1.4.2 ( mailto-free@example.org )`. No `x-api-key` header.

### B1 — `radiohed` (AC-3, AC-13, AC-19)

setlist.fm `GET /search/artists?artistName=radiohed&sort=relevance&p=1` → 404 `{"code":404,"status":"Not Found","message":"not found"}`. MusicBrainz answers:

```json
{
  "created": "2026-11-28T10:12:44.000Z",
  "count": 5983,
  "offset": 0,
  "artists": [
    { "id": "a74b1b7f-71a5-4011-9441-d0b5e4122711", "type": "Group", "score": 100, "name": "Radiohead",
      "sort-name": "Radiohead", "country": "GB", "tags": [ { "count": 20, "name": "alternative rock" } ] },
    { "id": "3f1d2c4b-5a6e-4f70-8a9b-0c1d2e3f4a5b", "type": "Person", "score": 81, "name": "Yannis RockRadioHermes",
      "sort-name": "RockRadioHermes, Yannis", "disambiguation": "" },
    { "id": "7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b", "type": "Group", "score": 73, "name": "radiohead 3",
      "disambiguation": "Radiohead tribute band" },
    { "id": "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a", "type": "Group", "score": 64, "name": "Radio Head Mondays" }
  ]
}
```

`suggestArtists(services, "radiohed")` →

```json
{
  "suggestions": [
    { "name": "Radiohead", "mbid": "a74b1b7f-71a5-4011-9441-d0b5e4122711", "source": "musicbrainz" },
    { "name": "Yannis RockRadioHermes", "mbid": "3f1d2c4b-5a6e-4f70-8a9b-0c1d2e3f4a5b", "source": "musicbrainz" },
    { "name": "radiohead 3", "mbid": "7e2a9c10-4b3d-4e5f-9a6b-1c2d3e4f5a6b", "disambiguation": "Radiohead tribute band", "source": "musicbrainz" }
  ],
  "fallback": "used"
}
```

- "Radio Head Mondays" (score 64) is left out.
- No `tags`, `country` or `type` key appears anywhere.
- Requests: setlist.fm search, then MusicBrainz.

`findArtists(services, "radiohed")` → `{ candidates: [the same three] }`, no `autoPick` key.

`findArtists(services, "radiohead")` on a fake where setlist.fm has none and MusicBrainz returns only `Radiohead` (score 100): candidates `[Radiohead, source "musicbrainz"]`, still no `autoPick` (AC-19).

### B2 — `arctic monky` and `ac/dc` (AC-3, AC-13)

`arctic monky` (decoded query `arctic~ monky~`), setlist.fm has none. MusicBrainz hits: Arctic Monkeys `ada7a83c-e3e1-40f1-93f9-3e73dbc9298a` 100; Antarctic Monkeys `1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a50` 83 (`"disambiguation": "Japanese garage band"`); Subarctic Monkeys `2c3d4e5f-6071-4829-9b0c-1d2e3f4a5b61` 83; Arctic Monkeyz `3d4e5f60-7182-4930-8c1d-2e3f4a5b6c72` 79; Thelonious Monk `4e5f6071-8293-4a41-9d2e-3f4a5b6c7d83` 69. → 4 suggestions in that order, Thelonious Monk dropped, `fallback: "used"`.

`ac/dc`: setlist.fm answers with AC/DC `66c662b6-6e2f-4930-8610-912e24c63ed1` → one suggestion `{ name: "AC/DC", mbid: "66c662b6-…", source: "setlistfm" }`, `fallback: "not-needed"`, no MusicBrainz request. The same name with setlist.fm answering 404: MusicBrainz is asked with decoded query `ac\/dc~`. Its body (`search-acdc.json`: AC/DC 100, AC/DC UK `5f607182-93a4-4b52-8e3f-4a5b6c7d8e94` 73, AC/DCeased 52) gives 2 suggestions.

### S1 — setlist.fm first (AC-12)

| Typed | setlist.fm answer | Suggestions | `fallback` | MusicBrainz requests |
|---|---|---|---|---|
| `Genesis` | `search-genesis.json` (Genesis "English rock band", Genesis "US psychedelic rock band", Genesis Owusu) | the 3, in order, `source: "setlistfm"`, Genesis Owusu without disambiguation | `not-needed` | 0 |
| `Bon` | `search-bon.json` (14 results) | the first 8 of setlist.fm's first 10 | `not-needed` | 0 |
| `Arctic Monkeys` | `search-arctic-monkeys.json` | 3 suggestions; Arctic Monkeys has no `disambiguation` key (setlist.fm gave `""`); no `autoPick` key in the result | `not-needed` | 0 |
| `Pearl` | Pearl Jam `83b9cbe7-9857-49e2-ab8e-b57b01038103`; Pearl Jam Tribute with `"mbid": ""`; "PEARL JAM" with `83B9CBE7-9857-49E2-AB8E-B57B01038103`; Pearl `6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d` | Pearl Jam, Pearl (the empty mbid and the upper-case duplicate are dropped) | `not-needed` | 0 |
| `Zz` | 1 result, `"mbid": ""` | `[]` | `not-needed` | 0 |

### S2 — Off, unavailable, errors (AC-11, AC-14 to AC-16)

| Case | Answers | Result | Requests |
|---|---|---|---|
| name `"   "` | — | `{ suggestions: [], fallback: "off" }` | 0 |
| name `"U2"`, setlist.fm 404 | — | `[]`, `off` | setlist.fm 1, MusicBrainz 0 |
| name `" a  b "` (typed `a b`, 3 characters), setlist.fm 404 | MusicBrainz 200 `{"artists":[]}` | `[]`, `used` | 1 + 1; decoded query `a b` |
| `radiohed`, services built without `musicBrainz` | setlist.fm 404 | `[]`, `off` | setlist.fm 1, nothing to musicbrainz.org |
| `radiohed`, `musicBrainz: { contact: "  ", appVersion: "0.1.0" }` | setlist.fm 404 | `[]`, `off` | the services have no MusicBrainz member |
| `radiohed` | setlist.fm 200 `{"type":"artists","itemsPerPage":30,"page":1,"total":0,"artist":[]}`, MusicBrainz as B1 | B1's result | 1 + 1 |
| `radiohed` | MusicBrainz 503 `{"error":"The MusicBrainz web server is currently busy. Please try again later."}`, `retry-after: 1` | `[]`, `unavailable`, no error | MusicBrainz 1, no sleep for the 503 |
| `radiohed` | MusicBrainz 500 / 429 / fetch rejects `ECONNRESET` / 200 body `<html>busy</html>` / 200 `{"artists": "none"}` | `[]`, `unavailable` | MusicBrainz 1 each |
| `radiohed` | MusicBrainz 200 with a hit `{ "score": "100", "id": "a74b…", "name": "Radiohead" }` and a hit with `"name": ""` | both skipped → `[]`, `used` | 1 |
| `Genesis` | setlist.fm 429 four times | the existing setlist.fm rate-limit error | setlist.fm 4, MusicBrainz 0 |
| `Genesis` | setlist.fm 500 | the existing setlist.fm request error naming 500 | MusicBrainz 0 |
| `Genesis`, settings store without key | — | the existing missing-setlist.fm-key error | 0 |

### T1 — Throttle and hold-back (AC-4, AC-5, AC-9)

One services object, setlist.fm always 404, MusicBrainz as B1 unless stated. The fake fetch answers without moving the clock.

| Calls, in order | MusicBrainz answers | MusicBrainz request starts |
|---|---|---|
| `suggestArtists("radiohed")`, `suggestArtists("radiohe")`, `findArtists("radiohed")` | 200, 200, 200 | T0+0 (after setlist.fm's), then ≥ 1100 ms after the previous MusicBrainz start each, regardless of setlist.fm's 500 ms spacing |
| `suggestArtists("radiohed")`, then `suggestArtists("radiohead")` | 503 `retry-after: 2`, then 200 | first at t; the first call gives `unavailable` at once; second at ≥ t + 2000 |
| same | 503 without `retry-after`, then 200 | second at ≥ t + 1100 (throttle wins over the 1 s default) |
| same | 503 `retry-after: 1.5`, then 200 | second at ≥ t + 1500 |
| `findArtists("radiohed")`, then `suggestArtists("radiohed")` | 503 `retry-after: 2`, then 200 | `findArtists` raises "Artist not found"; the suggestion's MusicBrainz request waits until ≥ t + 2000 (the hold-back is shared) |

Requester unit (AC-9), policy with busy status 503, `minIntervalMs: 1100`, `maxAttempts: 1`: answer 503 `Retry-After: 3` → `HttpError` with `kind: "rate-limited"`, `status: 503`, 1 fetch call, 0 sleeps; next request sleeps so that it starts at ≥ answer time + 3000. setlist.fm policy (no busy status): 503 → `HttpError` `kind: "status"`, `status: 503`, as today (PRD 0005 AC-9 example "503, empty body").

### T2 — Timeout and cancellation (AC-7, AC-17)

With fake timers and a fake MusicBrainz fetch that never answers on its own and rejects when its `init.signal` aborts:

- `suggestArtists(services, "radiohed")` → after 3000 ms `{ suggestions: [], fallback: "unavailable" }`; the MusicBrainz request's signal was aborted; at 2999 ms the step has not settled.
- After a 503 with `retry-after: 10`, the next `suggestArtists("radiohed")` gives `unavailable` after 3000 ms, and no MusicBrainz request is sent (the hold-back outlasts the timeout).
- An `AbortController` aborted before the call → `RunCancelledError`, 0 requests (setlist.fm and MusicBrainz).
- Aborted while the setlist.fm search is in flight → `RunCancelledError` at once; the late setlist.fm 404 is ignored; 0 MusicBrainz requests.
- Aborted at 500 ms while the MusicBrainz request is in flight → `RunCancelledError` (not `unavailable`); its request signal is aborted; no further request.
- Client level: `searchArtists("radiohed", { signal })` with `signal` already aborted → fails, 0 requests.

### R1 — Address refusal (AC-8)

A test drives the MusicBrainz client's requester (from the module's entry point) with `https://musicbrainz.org/ws/1/artist?query=x` or `https://example.org/ws/2/artist`: refused with `HttpError` `kind: "refused-url"`, 0 fetch calls.

### F1 — Search with `source` (AC-18, AC-20)

| Typed | setlist.fm | MusicBrainz | `findArtists` result |
|---|---|---|---|
| `Arctic Monkeys` | `search-arctic-monkeys.json` | — (0 requests) | the 3 candidates of PRD 0020 N2, each plus `source: "setlistfm"`; `autoPick` `{ name: "Arctic Monkeys", mbid: "ada7a83c-e3e1-40f1-93f9-3e73dbfd2c7c", source: "setlistfm" }` |
| `Genesis` | `search-genesis.json` | — | 3 candidates with `source: "setlistfm"`, no `autoPick` |
| `Bon` | `search-bon.json` | — | the first 10 (not 8), `source: "setlistfm"` |
| `Xyzzq Nonexistent` | 404 | 200 `{"artists":[]}` | "Artist not found" naming "Xyzzq Nonexistent" |
| `radiohed` | 404 | 503 | "Artist not found" naming "radiohed" |
| `radiohed` | 404 | not configured | "Artist not found", 0 MusicBrainz requests |
| `Mø` | 404 | (2 characters, not asked) | "Artist not found" |
| `"   "` | — | — | "Artist not found", 0 requests |

### X1 — Entry point and existing fakes (AC-21, AC-22)

- `Object.keys(await import("src/core/index.ts"))` equals PRD 0020 AC-11's value names plus `suggestArtists`.
- `ArtistSuggestion` and `SuggestArtistsResult` are importable types from `src/core/index.ts`; `createMusicBrainzClient` is not exported there.
- `createRunServices({ fetch, sleep, now, settings })` → exactly the six members of PRD 0020 AC-10 (no MusicBrainz key). The same with `musicBrainz: { contact: "https://example.org/playset", appVersion: "0.1.0" }` → seven members.
- A fake `{ findArtistCandidates }` from `test/setlistfm/helpers.ts`, unchanged, works for both steps.

### AC coverage

| AC | Examples |
|---|---|
| AC-1 | H1 |
| AC-2 | Q1 |
| AC-3 | B1, B2, S2 |
| AC-4 | T1 |
| AC-5 | T1, S2 |
| AC-6 | S2 |
| AC-7 | T2 |
| AC-8 | R1 |
| AC-9 | T1 |
| AC-10 | S2, X1 |
| AC-11 | S2 |
| AC-12 | S1, B2 |
| AC-13 | B1, B2, S2 |
| AC-14 | S2 |
| AC-15 | S2, T2 |
| AC-16 | S2 |
| AC-17 | T2 |
| AC-18 | F1 |
| AC-19 | B1, T1 |
| AC-20 | F1 |
| AC-21 | X1, S2 |
| AC-22 | X1 |

## Existing tests (for the user's approval)

These expected values change because PRDs 0005, 0012 and 0020 are superseded as listed below. Each change goes in the PR.

| File | Change |
|---|---|
| `test/setlistfm/artist-names.test.ts` | Expected candidates and `autoPick` objects from `findArtists` gain `source: "setlistfm"` (PRD 0020 AC-1, AC-2). The rule tested is unchanged. |
| `test/setlistfm/run-steps-artists.test.ts` | Same addition in the find-Artists expectations (PRD 0012 AC-1, AC-2). The AC-3 "Artist not found" tests stay unchanged (their fakes have no MusicBrainz, so the fallback is off). |
| `test/run/steps-run-unchanged.test.ts` | Same addition where it compares a find-Artists result. |
| `test/run/web-only-core.test.ts` | AC-10 type-level test: the service types also declare the optional MusicBrainz Artist search member (seven keys, one optional). The runtime "exactly the six members" tests stay as they are (built without `musicBrainz`). AC-11: the value list gains `suggestArtists`; the type list gains `ArtistSuggestion` and `SuggestArtistsResult`. |

Unchanged: `test/http/*` (new tests are added for AC-9), every test under `test/web/`, and all other tests.

## Changes to earlier PRDs

Every earlier PRD was checked. Those not listed are unchanged.

- **PRD 0005 — setlist.fm** (rules still alive after PRD 0020):
  - **AC-6, AC-7, AC-9** (setlist.fm throttle, 429, other statuses including 503 as a request error): unchanged. MusicBrainz has its own throttle (AC-4 here), and a busy status is opt-in per policy (AC-9 here).
  - **AC-12** (normalisation): unchanged; used only for setlist.fm candidates.
  - **AC-13** ("exactly one `GET /search/artists`"): still exactly one setlist.fm request. When setlist.fm has none, one MusicBrainz request may follow (AC-13, AC-19 here).
  - **AC-14** (auto-pick): applies to setlist.fm candidates only (AC-19 here).
  - **AC-15** ("Artist not found" when the search has no Artists): now raised only when the MusicBrainz fallback is off, fails or keeps no hit (AC-20 here).
  - **AC-16** (first 10, name/mbid/disambiguation): kept for setlist.fm candidates, which also gain `source`. MusicBrainz candidates are at most 8.
- **PRD 0012 — Run steps:**
  - The steps table gains the suggest-Artists step (services, name, `{ signal }` → `{ suggestions, fallback }`).
  - **AC-1**: unchanged when setlist.fm has Artists, except that candidates gain `source: "setlistfm"`.
  - **AC-2**: `autoPick` also carries `source`; it is never set for MusicBrainz candidates.
  - **AC-3**: the "Artist not found" error on no results is narrowed as in PRD 0005 AC-15 above. Empty name and pass-through of other setlist.fm errors are unchanged.
  - Non-goal "No cancellation for every step": the suggest-Artists step also takes a signal (AC-17 here).
- **PRD 0015 — Web contract:** no change by this Slice. `artistCandidateSchema` has no `source` and the server sends none. Every MusicBrainz candidate this core gives fits the schema (UUID mbid, non-empty name, disambiguation absent or non-empty, at most 8 ≤ 10). Adding `source` and the suggestions route to the contract is Slice 0022.
- **PRD 0016 — Web server:**
  - **AC-10**: unchanged. The server copies only `name`, `mbid` and `disambiguation`, so `source` is not sent.
  - **AC-11**: unchanged; "Artist not found" still maps to `200 { "artists": [] }`.
  - The server builds the services without `musicBrainz` until Slice 0023, so `/api/artists` answers as today. Once Slice 0023 passes the contact, a misspelt name answers MusicBrainz candidates instead of `[]`. MusicBrainz failures never reach the error catalogue (they give "Artist not found" → `[]`).
- **PRD 0018 — Web client:** no change by this Slice. Once Slice 0023 enables the fallback, AC-11's "No Artist found — check spelling" screen shows less often. Its "Nothing on setlist.fm matches" line stays true: it is shown only when MusicBrainz found nothing either. An Artist from MusicBrainz may open an empty Setlist list (E3/AC on empty pages); the wording for that is Slice 0024.
- **PRD 0019 — Admin page:** no change by this Slice; showing a missing MusicBrainz contact in the config list is Slice 0023.
- **PRD 0020 — Remove the CLI:**
  - **AC-1, AC-2**: the rules hold; expected objects gain `source: "setlistfm"`.
  - **AC-3**: unchanged (setlist.fm request rules).
  - **AC-10**: `createRunServices` accepts one more optional option, `musicBrainz`. The services have six members without it and seven with it. The service types declare the extra optional member.
  - **AC-11**: the exports gain `suggestArtists`, `ArtistSuggestion` and `SuggestArtistsResult`.
- **PRD 0014 — Host playlists, PRD 0017 — Web admin server:** unchanged.
- **PRDs 0001–0004, 0006–0011:** unchanged (or already removed by PRD 0020).

## Shared-file requests

For the orchestrator (this Slice does not edit shared files):

- **`src/core/index.ts`** — export the value `suggestArtists` and the types `ArtistSuggestion`, `SuggestArtistsResult` (AC-22).
- **`CLAUDE.md`**:
  - Architecture: add a `musicbrainz` module bullet ("Artist search on MusicBrainz as setlist.fm's typo fallback; one shared throttle ≥ 1.1 s, 503 holds back the next request, 3 s timeout; reached only through `createRunServices({ musicBrainz })`").
  - `run` bullet: add `suggestArtists` and the fallback in `findArtists`.
  - External API facts: add the research file's "Facts for CLAUDE.md".
- **`GLOSSARY.md`** — adds "Artist suggestion". **`docs/PLAN.md`** — no change.

## Decisions

- **D1 — Timeout (brief's open question): 3 seconds per MusicBrainz search, combined with the caller's signal.** The 3 seconds include waiting for the throttle or hold-back. When the time runs out, the in-flight request is aborted and the result is `fallback: "unavailable"` (on Search: "Artist not found"), never an error. A caller abort gives the existing "run cancelled" error instead, so the server can tell a gone Visitor from a slow MusicBrainz. The timeout runs on the platform's timers, so tests use fake timers.
- **D2 — `fallback` values.** `"not-needed"` = setlist.fm answered with Artists (even if all were dropped for lacking an mbid). `"used"` = MusicBrainz answered, possibly with no kept hit. `"off"` = MusicBrainz was not asked although nothing came from setlist.fm (empty name, under 3 characters, not configured). `"unavailable"` = MusicBrainz was asked and failed.
- **D3 — Escaping `&&` and `||`.** Every `&` and `|` is escaped one by one, which covers the two-character operators and is harmless for a lone `&`.
- **D4 — Blank contact = off.** A blank contact or app version is treated as no config, so Playset never sends an anonymous-looking User-Agent.
- **D5 — The setlist.fm search service keeps its shape.** `source` is added by the steps, so fakes of the service stay valid (AC-21).
- **D6 — Unreadable hits are skipped, an unreadable body is a failure.** One odd hit doesn't cost the Visitor the other suggestions.
- **D7 — Only 503 is "busy".** Any other MusicBrainz status (429 included) is a plain failure with no hold-back. MusicBrainz documents 503 as its rate-limit answer.

## Glossary terms used

- **Artist** — as defined in GLOSSARY.md.
- **Artist suggestion** — added to GLOSSARY.md by this Slice.
- **Visitor** — as defined in GLOSSARY.md.
- **Setlist** — as defined in GLOSSARY.md (Non-goals and earlier-PRD notes only).

"Suggestion", "fallback", "source", "busy", "hold-back", "typed name", "candidate", "auto-pick" and "exact match" are PRD-local or earlier-PRD words (PRD 0005, 0012, 0020), not glossary terms. "mbid", "score" and "disambiguation" are setlist.fm/MusicBrainz API terms.

## Open questions

None. Resolved by the orchestrator (logged in the Slice's decisions): `~` follows the rule as written — every token of 4 or more characters, counted before escaping (`ac\/dc~`, `U2 live~`); the brief's two examples were the inconsistency. The fallback runs only when setlist.fm finds no Artist, so names setlist.fm knows (AC/DC, U2) never reach it.
