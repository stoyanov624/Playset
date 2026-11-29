# PRD 0024 — Artist suggestions while typing

Status: Implemented
Slice: 24
Depends on: 0022
Module: src/web/client (owner), plus the Artist-field parts of `docs/design.md` (amendment text below, applied by the orchestrator with this PRD's approval) and the existing client tests and fixtures listed under "Changes to earlier PRDs".

## Problem

To find an **Artist** today a **Visitor** types the whole name, presses Search and picks from the candidates list (PRD 0018 AC-7 to AC-11). A misspelt name ends at "No Artist found — check spelling", and the Visitor only learns that after a full round trip. The contract (PRD 0022) and the server (Slice 23) now offer **Artist suggestions** for the name typed so far, from setlist.fm or, when setlist.fm has none, from MusicBrainz, and the submit-time Artist search can answer with MusicBrainz candidates too. The web app shows none of it: the Artist field is a plain input, `docs/design.md` bans search-as-you-type, and the Setlist list has no words for an Artist that setlist.fm doesn't know (an Artist found only on MusicBrainz gets an empty Setlist page with no name).

## Goal

The Artist field on `/` (and on the candidates screen) is an accessible combobox: once the trimmed text has 2 characters, Artist suggestions appear under it after a short pause, and picking one opens that Artist's Setlist list directly. Submitting the form works as today. MusicBrainz matches are labelled as close matches wherever they appear (suggestions and candidates), and the Setlist list tells the Visitor plainly when setlist.fm has no Setlists for the picked Artist.

## Non-goals

- **No server or contract change.** The client uses the existing suggestions route, schemas, `LIMITS.artistSuggestionMinLength` (2), `LIMITS.artistSuggestionsMax` (8), `LIMITS.artistSuggestionDebounceMs` (300), `LIMITS.artistNameMaxLength` (200) and the candidate `source` of PRD 0022 as they are. Whether MusicBrainz is asked, and when, is the server's business (Slice 23).
- **No suggestions on the setlist.fm link field.** It stays a plain input; typing in it sends nothing.
- **No inline completion.** The typed text is never changed by a suggestion or by moving the highlight; only the list shows the suggestions.
- **No auto-pick.** A single suggestion, or a suggestion whose name equals the typed text exactly, is never opened by itself. The candidates list is still always shown after Search (PRD 0018 AC-9), even for one MusicBrainz candidate.
- **No "recent searches"**, no remembered picks between visits, no suggestions stored anywhere but the page's own query cache for the current visit.
- **No popup before the Visitor edits.** The candidates screen's prefilled field (and a field filled from `/?artist=…`) shows no suggestions until the Visitor changes its text (see Open questions, resolved).
- **No error alert for suggestions.** A failed suggestions request never shows an alert, a message or an announcement; Search keeps its own errors (PRD 0018 AC-37 to AC-43).
- **No change to "No Artist found — check spelling"** (PRD 0018 AC-11). The server now answers no candidates only when both setlist.fm and MusicBrainz have none; the client's wording stays.
- **No new glossary term.** "Artist suggestion" is in `GLOSSARY.md` already (Slice 21).
- **No modal, overlay, dropdown shadow, toast or tooltip.** The list sits in the page flow.
- **No browser end-to-end tests.** Behaviour is tested in jsdom; pixel layout (44px options, wrapping, desktop width) is a manual run check.

## User stories

- As a Visitor, I want matching Artists to appear while I type, so that I can pick the right one without typing the whole name or pressing Search.
- As a Visitor who misspells a name ("radiohed"), I want close matches offered and labelled as such, so that I still find the Artist and know they are guesses.
- As a Visitor using only a keyboard or a screen reader, I want the list to follow the combobox pattern and announce how many suggestions there are, so that I can use it without seeing it.
- As a Visitor who picked an Artist setlist.fm doesn't know, I want the Setlist list to say so plainly, so that I don't think Playset is broken.
- As a Visitor on a slow or busy connection, I want typing and Search to keep working when suggestions fail, so that suggestions never get in my way.

## Words used in this PRD

PRD 0018's PRD-local words ("screen", "live region", "API client", "client error") and PRD 0022's ("Artist candidate", "source") keep their meanings. These are added; none is a glossary term:

- **Combobox**: the Artist input together with the popup under it, following the WAI-ARIA 1.2 combobox pattern with list autocomplete and no inline completion.
- **Popup**: what shows under the Artist input while the Visitor types: either the suggestion list (with an optional MusicBrainz note line above it), or a single status line ("Looking…" or the no-suggestions line).
- **Suggestion list**: the `listbox` of options, one per Artist suggestion.
- **Highlight**: the one option the arrow keys have moved to (`aria-selected="true"`, pointed to by the input's `aria-activedescendant`). DOM focus stays in the input.
- **Pick**: choosing an option (Enter on the highlighted option, or a click or tap on any option) or a candidate link.
- **Settled text**: the trimmed text of the input once the Visitor has stopped typing for `artistSuggestionDebounceMs` (300 ms).
- **MusicBrainz answer**: a suggestions answer, or an Artist search answer, whose Artists have `source: "musicbrainz"` (the server only falls back to MusicBrainz when setlist.fm has none, so an answer is all one source).
- **Unknown-Artist page**: a first Setlist page answered with no Setlists, no Artist name and `hasMore: false`: what the server answers for an Artist setlist.fm doesn't know.

## Acceptance criteria

All UI text in quotes is exact. "Announces X" means the live region's text becomes X. Time is the test's fake clock; "after 300 ms" means 300 ms after the last keystroke. "Search works as today" means PRD 0018 AC-7, AC-8, AC-11, AC-37 to AC-39 and AC-43 hold unchanged.

### Combobox

- **AC-1** — Given the Start screen or the candidates screen, when it renders, then the input labelled "Artist" (the visible label stays) has role `combobox`, `aria-autocomplete="list"`, `aria-expanded="false"` and an `aria-controls` that names the suggestion list's id; it has no `aria-activedescendant`. The input labelled "setlist.fm link" is not a combobox, and typing in it sends no suggestions request.

### When suggestions are asked for

- **AC-2** — Given the Artist input, when the Visitor types, then no suggestions request is sent before 300 ms have passed since the last keystroke; at 300 ms exactly one request is sent, for the trimmed text. A burst of keystrokes with less than 300 ms between them sends one request, for the text after the last keystroke.
- **AC-3** — Given the trimmed text has fewer than 2 characters, or more than 200, when the Visitor stops typing, then no suggestions request is sent and no popup shows; a popup already showing closes. Given an edit that leaves the trimmed text unchanged (adding or removing a leading or trailing space), then no new request is sent and the popup stays as it is.
- **AC-4** — Given a suggestions request is pending, when the trimmed text changes (including dropping below 2 characters), the Visitor submits the form, picks, or leaves the screen, then that request's cancel signal is aborted. Given an answer arrives for a text that is no longer the settled text (a late answer the fake didn't abort), then it is never shown or announced; only the answer for the current settled text is shown.
- **AC-5** — Given an answer was shown for a settled text earlier in the same visit, when the settled text becomes that text again, then that answer is shown again without a new request.
- **AC-6** — Given a suggestions request fails with `RATE_LIMITED` and a retry wait of s seconds, when the Visitor keeps typing, then no suggestions request is sent until s seconds have passed; the first settled text after that is asked for as usual. Without a retry wait, the next settled text is asked for as usual.

### What the popup shows

- **AC-7** — Given a suggestions request for the settled text is pending and no suggestion list is showing, when it is pending, then the popup shows the line "Looking…" with the spinner icon, `aria-expanded` stays `"false"`, and no option exists. Given a suggestion list for an earlier text is showing, then it stays, with its options, until the new answer arrives.
- **AC-8** — Given an answer with one or more suggestions from setlist.fm, when it arrives, then a list with role `listbox` and the accessible name "Artist suggestions" shows under the input, with one option per suggestion in the server's order; each option shows the Artist's name and, when present, the disambiguation below it. The input has `aria-expanded="true"`, no option is highlighted (every option has `aria-selected="false"` and the input has no `aria-activedescendant`), each option has a unique `id`, and no option is a link, a button or in the Tab order. No MusicBrainz note shows.
- **AC-9** — Given a MusicBrainz answer with one or more suggestions, when it arrives, then the line "Nothing on setlist.fm by that name. Close matches:" shows directly above the suggestion list (outside the `listbox`, not an option), and the options are as in AC-8.
- **AC-10** — Given an answer with no suggestions, when it arrives, then the popup shows the line "No suggestions. Press Search to look on setlist.fm.", there is no `listbox` option, and `aria-expanded` is `"false"`.
- **AC-11** — Given a suggestions request fails, whatever the failure (`RATE_LIMITED`, `UPSTREAM_UNAVAILABLE`, `INTERNAL`, `NOT_FOUND`, `INVALID_INPUT`, or a client error of PRD 0018 AC-49), when it settles, then the popup closes (no options, no line, `aria-expanded="false"`), no alert, error text or announcement appears, focus stays in the input with its text unchanged, and Search works as today for that text.
- **AC-12** — Given an answer is shown (a new one, or a cached one under AC-5), when it is shown, then the live region announces once: `<n> suggestions` ("1 suggestion") for setlist.fm suggestions; `Nothing on setlist.fm by that name. <n> close matches` ("1 close match") for a MusicBrainz answer; "No suggestions" for an empty answer. Keystrokes, "Looking…", a failed request and a late answer announce nothing.
- **AC-13** — Given any popup state, when it appears, changes or closes, then focus never leaves the input, the Visitor can keep typing, and the Search button keeps its label and works as today. No suggestion is ever picked by itself: a single suggestion, even one whose name equals the typed text, waits for the Visitor.

### Keyboard

- **AC-14** — Given a suggestion list with options is showing, when the Visitor presses ArrowDown, then the highlight moves to the first option when none is highlighted, otherwise to the next one, and from the last option back to the first. ArrowUp moves to the last option when none is highlighted, otherwise to the previous one, and from the first back to the last. The highlighted option has `aria-selected="true"`, every other option `"false"`, and the input's `aria-activedescendant` is the highlighted option's `id`. Focus stays in the input and its text is unchanged. Any edit of the text removes the highlight.
- **AC-15** — Given the popup was closed by Escape or a click outside while an answer with options exists for the current settled text, when the Visitor presses ArrowDown in the input, then the suggestion list shows again with the first option highlighted. Given there is no such answer (none yet, an empty answer, a failure, or text under 2 characters), then ArrowDown changes nothing.
- **AC-16** — Given an option is highlighted, when the Visitor presses Enter, then that suggestion is picked (AC-19) and no Artist search is sent. Given no option is highlighted (list showing, "Looking…", no-suggestions line or no popup), when the Visitor presses Enter, then the form is submitted and Search works as today; the popup closes, any pending suggestions request is aborted, and no suggestion popup appears afterwards for that text.
- **AC-17** — Given the popup is showing, when the Visitor presses Escape, then it closes (`aria-expanded="false"`, no `aria-activedescendant`, no option or line visible) and the text is unchanged. A second Escape leaves the text unchanged too. The popup stays closed, even when a pending answer arrives, until the Visitor edits the text (it then follows AC-2 to AC-10) or presses ArrowDown (AC-15).
- **AC-18** — Given the popup is showing, when the Visitor presses Tab, then the popup closes, nothing is picked, the URL doesn't change and focus moves to the Search button. Home and End move the caret in the text and never change the highlight.

### Pointer

- **AC-19** — Given a suggestion list is showing, when the Visitor clicks or taps an option, then that suggestion is picked. When the Visitor clicks anywhere outside the input and the popup, then the popup closes without a pick (a click on Search also submits the form as today).

### Picking

- **AC-20** — Given a suggestion is picked, when the pick happens, then the URL becomes `/artists/<mbid>`, no Artist search is sent, the Setlist list opens with the picked Artist's name as its `h1` while page 1 loads (as for a candidate, PRD 0018 AC-10 and AC-15), and focus moves to that heading (PRD 0018 AC-3). Browser Back returns to the screen the pick was made on: the Start screen, or the candidates for the same name without a new Artist search (PRD 0018 AC-4).
- **AC-21** — Given a suggestion or a candidate is picked, when it came from a MusicBrainz answer, then the Setlist list it opens knows the Artist was found on MusicBrainz (used by AC-24). A pick from setlist.fm, a Setlist list opened from a typed URL, and a reload carry no such knowledge.

### Candidates screen

- **AC-22** — Given the candidates screen (or "No Artist found"), when it renders with the searched name in the input, then the field behaves as on the Start screen (AC-1 to AC-21), except that no suggestions request is sent and no popup shows until the Visitor edits the text; the first edit follows AC-2. This also holds for `/?artist=…` opened directly or reached by Back.
- **AC-23** — Given an Artist search answer that is a MusicBrainz answer, when the candidates render, then the line "Nothing on setlist.fm by that name. Close matches:" shows after the line `<n> Artists found for "<name>"` and before the candidate list; the list is otherwise as in PRD 0018 AC-9, and it is shown even for one candidate (never auto-picked). Given candidates from setlist.fm, then no such line shows.

### Setlist list for an Artist setlist.fm doesn't know

- **AC-24** — Given `/artists/:mbid` answers page 1 with an unknown-Artist page, when it renders, then the `h1` is the picked Artist's name when the Visitor came by a pick, otherwise "Artist"; under it an `h2` reads "No Setlists on setlist.fm", followed by "setlist.fm has no Setlists for this Artist yet.", then — only when the pick came from a MusicBrainz answer (AC-21) — "This Artist was found on MusicBrainz, so setlist.fm may not know it.", then a link "Search for another Artist" to `/`. There is no "Load more Setlists" button, no "That's every Setlist on setlist.fm." line and no "No Setlists with songs yet" heading. The document title follows PRD 0018 (`<Artist> – Setlists – Playset` with a picked name, `Setlists – Playset` without), and focus moves to the `h1`.
- **AC-25** — Given page 1 has no Setlists but the answer carries an Artist name, or page 1 has `hasMore: true` and a later page ends the list with no Setlists shown, when it renders, then PRD 0018 AC-19 and AC-18 hold unchanged ("No Setlists with songs yet", "setlist.fm has no Setlist with songs for this Artist.", focus on that heading after Load more). Given page 1 has no Setlists and `hasMore: true`, then PRD 0018 AC-19's "Load more" line holds unchanged.

### API client

- **AC-26** — Given the API client built on a fetch function, when Artist suggestions are asked for the name `Sigur Rós` with a cancel signal, then it sends `GET /api/artist-suggestions?name=Sigur%20R%C3%B3s` with `Accept: application/json` and that signal, and resolves with the answer parsed by the contract's suggestions answer schema (`source` included). The name is sent as given (the field trims it before asking). Error answers fail as in PRD 0018 AC-48 (code, message, hint, retry wait from `Retry-After`); no answer, a non-JSON body or a body failing the schema (a suggestion without `source`, 9 suggestions) fail with the client errors of PRD 0018 AC-49; an aborted signal fails as cancelled, never as an error code.

### Accessibility

- **AC-27** — Given each of these states, when it is checked with axe, then there are no violations; each also has exactly one `h1` (PRD 0018 AC-1), shows icons only as hidden lucide icons beside text (PRD 0018 AC-54), and never says "tracklist", "gig" or "band" in the app's own words: Start with the suggestion list open and nothing highlighted; with an option highlighted; with the MusicBrainz note; with "Looking…"; with the no-suggestions line; with the popup closed by Escape; candidates with the MusicBrainz note; the candidates screen with the suggestion list open; the unknown-Artist page with a picked name and the MusicBrainz sentence; the unknown-Artist page opened directly (`h1` "Artist").

## Examples

All answers pass the contract's schemas. Mbids of the Arctic Monkeys candidates are the client fixtures' (PRD 0018 E1).

### X1 — setlist.fm suggestions for "arct" (AC-2, AC-7, AC-8, AC-12, AC-14)

Visitor types `arct` (keystrokes at 0, 80, 160, 240 ms). At 539 ms: no request. At 540 ms: `suggestArtists("arct", signal)` once. While pending: popup line "Looking…", `aria-expanded="false"`. Answer:

```json
{ "artists": [
  { "name": "Arctic Monkeys", "mbid": "ada7a83c-e3e1-40f1-93f9-3e73dbc9298a", "disambiguation": "English rock band from Sheffield", "source": "setlistfm" },
  { "name": "The Arctic Monkeys", "mbid": "1c3a5e7f-2b4d-4f6a-8c0e-1a2b3c4d5e6f", "disambiguation": "1960s cover act", "source": "setlistfm" },
  { "name": "Arctic Monkeys Tribute", "mbid": "7d9e1f3a-5b7c-4d9e-a1f3-5b7c9d1e3f5a", "source": "setlistfm" }
] }
```

→ listbox "Artist suggestions" with options "Arctic Monkeys / English rock band from Sheffield", "The Arctic Monkeys / 1960s cover act", "Arctic Monkeys Tribute"; `aria-expanded="true"`; no highlight; announces "3 suggestions"; no MusicBrainz line. ArrowDown → option 1 `aria-selected="true"`, input `aria-activedescendant` = its id, input value still "arct". ArrowDown ×2 → option 3. ArrowDown → option 1 (wrap). ArrowUp → option 3 (wrap). Typing `i` → no highlight; after 300 ms `suggestArtists("arcti")`; the three options stay until that answer arrives.

Short names: `U2` and `MØ` (2 characters) are asked for; `U`, ` U `, `M` are not. Typing `arct ` (trailing space) after the "arct" answer → no new request. A pasted name of 201 characters → no request, no popup.

### X2 — MusicBrainz suggestions for "radiohed" (AC-9, AC-12, AC-16, AC-20, AC-21)

`suggestArtists("radiohed")` answers:

```json
{ "artists": [
  { "name": "Radiohead", "mbid": "a74b1b7f-71a5-4011-9441-d0b5e4122711", "disambiguation": "English rock band", "source": "musicbrainz" }
] }
```

→ line "Nothing on setlist.fm by that name. Close matches:" above the listbox; one option "Radiohead / English rock band"; announces "Nothing on setlist.fm by that name. 1 close match". Nothing happens by itself. ArrowDown, Enter → URL `/artists/a74b1b7f-71a5-4011-9441-d0b5e4122711`, `searchArtists` never called, Setlist list `h1` "Radiohead" (focused) while page 1 loads; title "Radiohead – Setlists – Playset". Browser Back → Start screen.

Eight setlist.fm suggestions for "the na" (The National, The Naked and Famous, The Nationals, The Natvral, The Nazarenes, The Natural Born Chillers, The Nashville Pussy, The Nadas) → 8 options, announces "8 suggestions".

### X3 — No suggestions (AC-10, AC-12)

`suggestArtists("xq")` → `{ "artists": [] }` → line "No suggestions. Press Search to look on setlist.fm.", no option, `aria-expanded="false"`, announces "No suggestions". Enter → `searchArtists("xq")` once, URL `/?artist=xq` (today's flow).

### X4 — Debounce, abort and late answers with fake timers (AC-2, AC-4, AC-5, AC-16)

| Step (fake clock) | Requests | Screen |
|---|---|---|
| type `rad` at 0–160 ms | none before 460 ms; `suggestArtists("rad", s1)` at 460 ms | "Looking…" |
| type `i` at 600 ms (s1 still pending) | s1 aborted; `suggestArtists("radi", s2)` at 900 ms | "Looking…" |
| s1's fake ignores the abort and resolves at 950 ms with "Radiohead" | — | nothing shown or announced for "rad" |
| s2 resolves with Radiohead, Radio Moscow | — | two options, announces "2 suggestions" |
| Backspace at 2000 ms (text `rad`) | "rad" was never shown (its answer came late), so it is asked again: `suggestArtists("rad", s3)` at 2300 ms | the "radi" list stays until s3 answers |
| type `i` again (text `radi`) | none at 300 ms later: cached | "Radiohead", "Radio Moscow" again, announces "2 suggestions" |
| type `o h` then Enter within 300 ms | no suggestions request; `searchArtists("radio h")` once | popup closed; no popup appears later |
| clear to `r` | pending request (if any) aborted; none sent | popup closed |

### X5 — Escape, Tab, Home/End, click outside (AC-15, AC-17, AC-18, AC-19)

With the X1 list showing and option 2 highlighted:

- Escape → popup closed, `aria-expanded="false"`, no `aria-activedescendant`, value "arct"; Escape again → value still "arct". ArrowDown → list back, option 1 highlighted.
- Tab → popup closed, focus on the Search button, URL `/`, nothing picked.
- Home / End → caret at start / end of "arct"; option 2 stays highlighted.
- Click on the page's h1 → popup closed. Click on option "The Arctic Monkeys" → URL `/artists/1c3a5e7f-2b4d-4f6a-8c0e-1a2b3c4d5e6f`, `h1` "The Arctic Monkeys".
- Escape while `suggestArtists("arcti")` is pending, then it resolves → popup stays closed; ArrowDown → that answer's list with option 1 highlighted.

### X6 — Failures (AC-6, AC-11)

| Request fails with | Screen |
|---|---|
| `RATE_LIMITED`, "Too many suggestions from here.", hint "Wait a moment, then type again.", retry wait 30 | popup closed, nothing announced, no alert. Typing during the next 30 s sends no suggestions request; Search still sends `searchArtists`. At 30 s the next settled text is asked for. |
| `RATE_LIMITED` with no retry wait | popup closed; the next settled text is asked for |
| `UPSTREAM_UNAVAILABLE`, "setlist.fm isn't answering right now.", "Try again in a minute." | popup closed, previous list (if any) gone, focus in the input |
| `INTERNAL` "Something went wrong on our side." | same |
| `NOT_FOUND` (a server without the suggestions route) | same |
| a plain rejected promise (the fake's "unexpected call") | same |

In each case Enter afterwards → `searchArtists` with the text, as today.

### X7 — Candidates screen (AC-22, AC-23)

`/?artist=arctic%20monkeys` → candidates as in PRD 0018 E1; the input holds "arctic monkeys", no `suggestArtists` call, no popup, even after 1 s. Visitor types `x` → after 300 ms `suggestArtists("arctic monkeysx")`. Clearing to `radiohed` and picking the X2 option → `/artists/a74b1b7f-…`; Back → the "arctic monkeys" candidates again, `searchArtists` called once in total.

Search for `radiohed` answers with X2's Radiohead (`source: "musicbrainz"`) → `h1` "Pick the Artist", `1 Artist found for "radiohed"`, then "Nothing on setlist.fm by that name. Close matches:", then the list with one link "Radiohead / English rock band"; the app doesn't move on. The E1 answer (setlist.fm) shows no such line.

### X8 — Artist setlist.fm doesn't know (AC-21, AC-24, AC-25)

Visitor types `nordlys trio`; `suggestArtists` answers `{ "artists": [ { "name": "Nordlys Trio", "mbid": "3c9e1d2a-6b4f-4e8a-9d0c-1f2e3a4b5c6d", "disambiguation": "Norwegian jazz trio", "source": "musicbrainz" } ] }`. Picking it → `getArtistSetlists("3c9e1d2a-6b4f-4e8a-9d0c-1f2e3a4b5c6d", 1)` answers `{ "artist": { "mbid": "3c9e1d2a-6b4f-4e8a-9d0c-1f2e3a4b5c6d" }, "setlists": [], "hasMore": false }` →

```
Nordlys Trio                                   h1 (focused)
No Setlists on setlist.fm                      h2
setlist.fm has no Setlists for this Artist yet.
This Artist was found on MusicBrainz, so setlist.fm may not know it.
[ Search for another Artist ] → /
```

Title "Nordlys Trio – Setlists – Playset".

| How the list was reached | Page 1 answer | Screen |
|---|---|---|
| setlist.fm candidate "Pearl Jam" | `{ "artist": { "mbid": "83b9cbe7-9857-49e2-ab8e-b57b01038103" }, "setlists": [], "hasMore": false }` | `h1` "Pearl Jam", `h2` "No Setlists on setlist.fm", "setlist.fm has no Setlists for this Artist yet.", no MusicBrainz sentence |
| `/artists/83b9cbe7-9857-49e2-ab8e-b57b01038103` opened directly | same | `h1` "Artist", same `h2` and line, no MusicBrainz sentence, title "Setlists – Playset" |
| MusicBrainz pick, then reload | same | as "opened directly" |
| setlist.fm candidate "Pearl Jam" | `{ "artist": { "mbid": "83b9…", "name": "Pearl Jam" }, "setlists": [], "hasMore": false }` | PRD 0018 AC-19: `h2` "No Setlists with songs yet" |
| directly | page 1 `{ "artist": { "mbid": "83b9…" }, "setlists": [], "hasMore": true }`, then page 2 same with `hasMore: false` | page 1: "No Setlists with songs among the newest ones. Load more to look further back."; after Load more: `h2` "No Setlists with songs yet" (focused) |

### X9 — The real API client (AC-26)

| Call | Request / fake fetch answer | Result |
|---|---|---|
| `suggestArtists("Sigur Rós", signal)` | `GET /api/artist-suggestions?name=Sigur%20R%C3%B3s`, `Accept: application/json`, the signal | — |
| — | 200 `{"artists":[{"name":"Sigur Rós","mbid":"F6F2A6F3-0B3B-4C0E-8C7A-2D5E7F9A1B3C","disambiguation":"Icelandic post-rock band","source":"setlistfm"}]}` | `{ artists: [ { name: "Sigur Rós", mbid: "f6f2a6f3-0b3b-4c0e-8c7a-2d5e7f9a1b3c", disambiguation: "Icelandic post-rock band", source: "setlistfm" } ] }` |
| `suggestArtists("radiohed")` | 200 X2's body | that answer, `source: "musicbrainz"` |
| `suggestArtists("xq")` | 200 `{"artists":[]}` | `{ artists: [] }` |
| — | 429, `Retry-After: 30`, `{"error":{"code":"RATE_LIMITED","message":"Too many suggestions from here.","hint":"Wait a moment, then type again."}}` | `ApiCallError` `RATE_LIMITED`, that message and hint, `retryAfterSeconds` 30 |
| — | 503 `{"error":{"code":"UPSTREAM_UNAVAILABLE","message":"setlist.fm isn't answering right now.","hint":"Try again in a minute."}}` | `ApiCallError` `UPSTREAM_UNAVAILABLE`, no retry wait |
| — | 200 with a suggestion lacking `source`, or 9 suggestions | `INTERNAL`, "Something went wrong on our side.", "Please try again in a minute." |
| — | fetch rejects `TypeError: Failed to fetch` | `UPSTREAM_UNAVAILABLE`, "Playset isn't answering right now.", "Check your connection and try again in a minute." |
| — | signal aborted before the answer | rejects with the abort reason |

### X10 — Accessibility states (AC-1, AC-27)

The states of AC-27 built from X1 (open, highlighted), X2 (MusicBrainz note), X4 ("Looking…"), X3 (no suggestions), X5 (closed by Escape), X7 (candidates with the note; candidates screen after an edit), X8 (both unknown-Artist wordings). In each: axe clean, one `h1`, lucide icons hidden beside text (the "Looking…" spinner), no "tracklist", "gig" or "band" in the app's own words (server data such as "English rock band" is excluded, as in the existing word check).

### AC coverage

| AC | Examples |
|---|---|
| AC-1 | X1, X10 |
| AC-2, AC-3 | X1, X4 |
| AC-4, AC-5 | X4 |
| AC-6 | X6 |
| AC-7, AC-8 | X1 |
| AC-9 | X2 |
| AC-10 | X3 |
| AC-11 | X6 |
| AC-12 | X1, X2, X3, X4 |
| AC-13 | X2 |
| AC-14 | X1 |
| AC-15 | X5 |
| AC-16 | X2, X3, X4 |
| AC-17, AC-18 | X5 |
| AC-19 | X5 |
| AC-20 | X2, X5, X7 |
| AC-21 | X2, X8 |
| AC-22, AC-23 | X7 |
| AC-24, AC-25 | X8 |
| AC-26 | X9 |
| AC-27 | X10 |

## Test seam

As in PRD 0018 (tests import only `App`, the API client module and the fixtures). Added:

| What | Where | Shape |
|---|---|---|
| API client type | `src/web/client/api/index.ts`, type `PlaysetApi` | gains `suggestArtists(name, signal?) → ArtistSuggestionsResponse` (a promise; the contract's type). |
| Real client | `createHttpApi({ fetch })` | implements `suggestArtists` over `ROUTES.artistSuggestions` (AC-26). |
| Fake API client | `test/web/client/fixtures/fake-api.ts` | gains a `suggestArtists` spy; when not given an answer it rejects like the other calls, which the Artist field treats as a silent failure (AC-11), so existing tests need no answer for it. |

Timing tests use `vi.useFakeTimers({ shouldAdvanceTime: true })` with `openApp(api, path, { fakeTimers: true })` (existing seam).

## Manual run check

With `npm run web` and a real server (Slice 23 merged): at 375 px the suggestion list sits under the input, full input width, pushing Search down, each option at least 44 px high, long names ("Godspeed You! Black Emperor", "Kölner Philharmonie Großer Saal") wrap with no ellipsis; at ≥ 48rem it sits under the input + button row and spans the input only; the highlighted option has the sunk background and a full spike outline on all four sides (no side bar, no pink fill); hover tints only under `(hover: hover)`; no shadow; under reduced motion the list appears without transition and the "Looking…" spinner is static; both colour schemes; a screen reader (VoiceOver) reads "Artist, combobox", the option count and the highlighted option.

## Amendment to `docs/design.md` (applied by the orchestrator with this PRD)

Exact text. Each block names where it goes.

**1. §5.1, replace the bullet "Two separate `<form>`s, each submits on Enter. No search-as-you-type, no autocomplete list." with:**

> - Two separate `<form>`s, each submits on Enter (with no suggestion highlighted, for the Artist form).
> - The Artist field suggests Artists while the Visitor types (5.1a). This lift is for the Artist field only: the setlist.fm link field has no suggestions, and no field completes the typed text inline.

**2. Add after §5.1 (before §5.2):**

> ### 5.1a Artist suggestions (Artist field on Start and candidates)
> ```
> │ Artist                              │ <label> sm 700
> │ [radioh|_______________________]    │ input, --control-h, --border-control
> │ ┌─────────────────────────────────┐ │ listbox: bg paper, 1px ink-soft border, radius none,
> │ │ Radiohead                       │ │ directly under the input, full input width, in flow
> │ │ English rock band               │ │ (pushes the Search button down; no overlay, no shadow)
> │ ├─────────────────────────────────┤ │ hair rule between options
> │ │▓Radiohead Tribute▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓│ │ highlighted = bg sunk + 3px spike outline inset on all four sides
> │ ├─────────────────────────────────┤ │
> │ │ Radiohead Jazz                  │ │ name base 700 (text font, not display), min 44px
> │ └─────────────────────────────────┘ │ max 8 options, no inner scroll
> │ [ (search) Search              ]    │ primary, unchanged
> ```
> MusicBrainz answer (sm ink-soft line above the listbox, not an option):
> ```
> │ [radiohed______________________]    │
> │ Nothing on setlist.fm by that name. │ sm ink-soft
> │ Close matches:                      │
> │ ┌─────────────────────────────────┐ │
> │ │ Radiohead                       │ │
> │ │ English rock band               │ │ disambiguation sm ink-soft
> │ └─────────────────────────────────┘ │
> ```
> Looking and empty (one sm ink-soft line under the input, no box):
> ```
> │ [radioh________________________]    │
> │ (◌) Looking…                        │ only when no earlier list is showing
> │ No suggestions. Press Search to     │ empty answer; not an option
> │ look on setlist.fm.                 │
> ```
> - Appears 300 ms after the last keystroke once the trimmed text has 2 characters; an earlier list stays while the next one loads. Failures close the popup silently; Search shows its own errors.
> - Desktop ≥ 48rem: the listbox spans the input only (not the button) and sits below the input + button row.
> - Options: name base 700 (text font), disambiguation sm ink-soft below; padding-block `--space-2`, padding-inline `--space-3`, min-height `--target`; `--border-hair` between options. Long names wrap (`overflow-wrap: anywhere`), never ellipsis.
> - Highlight (keyboard): bg `--color-sunk` plus `outline: 3px solid var(--color-spike); outline-offset: -3px` (all four sides). Hover (`@media (hover: hover)`): bg `--color-sunk` only. No pink fill: pink stays for the one primary action.
> - No entrance transition; under reduced motion nothing animates and the spinner is static.
> - The popup never moves focus; the input keeps its own focus ring.
> - On the candidates screen the prefilled field shows no popup until the Visitor edits the text.

**3. §5.2, after the candidates wireframe's bullets, add:**

> - MusicBrainz candidates (Search found nothing on setlist.fm): the sm ink-soft line "Nothing on setlist.fm by that name. Close matches:" sits between the "… found for" line and the list. Still never auto-navigates.

**4. §5.3, after the "Empty" wireframe, add:**

> Artist setlist.fm doesn't know (page 1 empty, no Artist name, no more pages):
> ```
> │ Nordlys Trio                        │ h1 (picked name, else "Artist")
> │                                     │
> │ No Setlists on setlist.fm           │ h2 display lg
> │ setlist.fm has no Setlists for this │ body ink-soft
> │ Artist yet. This Artist was found   │ second sentence only after a
> │ on MusicBrainz, so setlist.fm may   │ MusicBrainz pick
> │ not know it.                        │
> │ [ Search for another Artist    ]    │ secondary (link to /)
> ```

**5. §6.2, add after the "Artist input" bullet:**

> - Artist input is a combobox (WAI-ARIA 1.2, list autocomplete, no inline completion): `role="combobox"`, `aria-autocomplete="list"`, `aria-expanded`, `aria-controls` → `<ul role="listbox" aria-label="Artist suggestions">` of `<li role="option" id=… aria-selected>`; `aria-activedescendant` on the input names the highlighted option; DOM focus stays in the input; the visible `<label>` stays. Keys: ArrowDown/ArrowUp move the highlight (wrapping; ArrowDown reopens a closed list), Enter picks the highlighted option or submits when none is, Escape closes (never clears the text), Tab closes and moves on without picking, Home/End stay text keys. Click or tap picks; a click outside closes. Look in 5.1a.

**6. §6.10, in the live-region list, after "rate-limit start/end", add:** `, suggestion counts ("3 suggestions", "No suggestions", "Nothing on setlist.fm by that name. 1 close match")`.

**7. §8 "Also banned in Playset", replace the bullet "Search-as-you-type, autocomplete dropdowns, auto-picking a single Artist, infinite scroll (Load more is explicit)." with:**

> - Search-as-you-type and autocomplete lists anywhere except the Artist field's suggestions (5.1a); inline completion of typed text; auto-picking an Artist (a single candidate or suggestion is never opened by itself); suggestion lists as floating overlays with shadows; infinite scroll (Load more is explicit).

## Changes to earlier PRDs

Every earlier PRD was checked.

- **PRD 0018 — Visitor web app:** changed.
  - Non-goal "No search-as-you-type, no autocomplete list": lifted for the Artist field only (AC-1 to AC-21). "No auto-pick" and "no infinite scroll" stay.
  - AC-6 "Typing in the Artist input sends no request": superseded. Typing still never sends an Artist search and never changes the URL; it now sends suggestions requests (AC-2, AC-3). The rest of AC-6 holds.
  - AC-7, AC-8, AC-11, AC-12, AC-43: unchanged, with AC-16's rule that Enter picks when an option is highlighted.
  - AC-9: holds; a MusicBrainz answer adds the note line (AC-23).
  - AC-10: holds; a MusicBrainz candidate also carries its origin to the Setlist list (AC-21).
  - AC-15: the "else 'Setlists'" heading fallback still holds for lists with rows and while loading; on an unknown-Artist page the fallback is "Artist" (AC-24).
  - AC-19: its first sentence now applies only when the empty page 1 carries an Artist name (AC-25); an unknown-Artist page shows AC-24 instead. Its second sentence (page 1 empty with `hasMore: true`) and AC-18 are unchanged.
  - AC-47: the API client gains the suggestions call (AC-26); the other requests are unchanged.
  - AC-52, AC-1, AC-54: the new states join their lists (AC-27).
  - AC-3, AC-4, AC-53: unchanged (a pick moves focus to the Setlist list `h1`; Back still shows candidates without a new search; the keyboard path Enter-with-no-highlight still searches).
  - "Notes added during review": unchanged.
- **0013 — design lock (`docs/design.md`, not a PRD):** amended by the text above (5.1, new 5.1a, 5.2, 5.3, 6.2, 6.10, 8). Auto-pick, modals, toasts and overlays stay banned.
- **PRD 0022 — Artist suggestions contract:** unchanged. Its non-goal "No client change in what the Visitor sees" was scoped to Slice 22; this Slice is that change. AC-13 (candidates parsed with `source`) holds; the client now reads `source`.
- **PRD 0021 — Artist suggestions core:** unchanged. The client never auto-picks a suggestion, matching the core's rule that MusicBrainz candidates are never auto-picked.
- **PRD 0016 — Web server:** unchanged. Its non-goal "No Artist name on the Setlist page" is why an unknown-Artist page has no name; AC-24 relies on it.
- **Slice 23 (server suggestions; PRD 0023 not yet written on this branch):** no dependency for tests (the API client is faked). Before Slice 23 merges, the real server answers `NOT_FOUND` for the suggestions route, which AC-11 handles silently.
- **PRD 0015 — Web contract:** unchanged.
- **PRD 0017 — Web admin server, PRD 0019 — Admin page:** unchanged.
- **PRD 0020 — Remove the CLI:** unchanged.
- **PRDs 0001–0012, 0014:** unchanged (no client behaviour). Auto-pick (PRD 0005, PRD 0012) stays a core rule the web never uses.

### Existing client tests and fixtures that change

Each is listed in the PR for the user's approval.

- `test/web/client/fixtures/fake-api.ts` — gains the `suggestArtists` spy (rejects when not given an answer). Needed because `PlaysetApi` gains the call (typecheck).
- `test/web/client/start.test.tsx` — "AC-6: typing in the Artist input sends no request": superseded by AC-2; renamed to state what still holds ("typing in the Artist input never searches or leaves the Start screen") and kept asserting no `searchArtists` call and URL `/`.
- `test/web/client/setlist-list.test.tsx`:
  - "AC-15: without a name in the answer or a picked candidate the heading reads Setlists" — uses an empty unnamed page, which is now an unknown-Artist page (`h1` "Artist"). Changes to a page with rows and no Artist name, so it still pins the "Setlists" fallback.
  - "AC-19: an empty first page with no more pages says there are no Setlists with songs yet" — its page has no name; changes to a page carrying `name: "Pearl Jam"` (AC-25). The unnamed case moves to new AC-24 tests.
  - "AC-52: the empty Setlist list has no axe violations" — waits for "No Setlists with songs yet" on an unnamed page; changes to the named empty page (the unknown-Artist page gets its own axe test under AC-27).
  - "AC-18: when the list is still empty and the last page adds nothing, focus moves to the empty-state heading" — unchanged (page 1 has `hasMore: true`).
- `test/web/client/App.test.tsx` — "AC-2: the Setlist list of an Artist whose name is unknown is titled Setlists – Playset": waits for "No Setlists with songs yet" on an unnamed page; changes to wait for "No Setlists on setlist.fm" (the title "Setlists – Playset" is unchanged).
- `test/web/client/screen-states.test.tsx` — state "the empty Setlist list" (used by "AC-1: … has exactly one h1", "AC-54: … shows icons only as hidden lucide icons beside text, and no glyph icons", "AC-1: … never says tracklist, gig or band in the app's own words"): its setup waits for "No Setlists with songs yet" on an unnamed page; changes to the named empty page. The AC-27 states are added to the list.
- `test/web/client/fixtures/values.ts` — additions only (suggestion answers, a named empty page, the Nordlys Trio page); `emptyPage` is unchanged.

No other existing test changes: tests that type and press Enter or click Search within 300 ms send no suggestions request (AC-16), and any stray suggestions call to the default fake rejects silently (AC-11); `linksTo("/artists/")` counts are unaffected because options are not links.

## Shared-file requests

For the orchestrator:

- **`docs/design.md`:** apply the amendment above.
- **CLAUDE.md:** under `src/web/client/`, add "Artist field = combobox with Artist suggestions (debounced, cancelled when stale, MusicBrainz matches labelled)".
- **`docs/phases/web-ui.md`:** none (already superseded by `docs/phases/artist-suggestions.md`).
- **GLOSSARY.md, package.json, lockfile, configs, `src/core/index.ts`, docs/PLAN.md:** none.

## Glossary terms used

- **Artist**, **Artist suggestion**, **Visitor**, **Setlist** — as defined in GLOSSARY.md.

"Combobox", "popup", "suggestion list", "highlight", "pick", "settled text", "MusicBrainz answer" and "unknown-Artist page" are PRD-local words defined above, not glossary terms.

## Decisions (made by the PRD writer, for the orchestrator to confirm in `.ralph/decisions.md`)

1. **The prefilled field shows no popup until an edit** (the brief's open question): the Visitor already searched that name and is looking at its candidates; a popup over them would repeat the list and cost a request.
2. **Any failure closes the popup silently**, not only the three codes in the brief: `NOT_FOUND` (server without the route), `INVALID_INPUT` and client errors too, so the field never shows an error the Visitor can't act on.
3. **After `RATE_LIMITED` with a retry wait, no suggestions request until it passes** (AC-6): otherwise every keystroke would hit the per-IP limit again and count against it.
4. **No request for more than 200 characters** (AC-3), so `INVALID_INPUT` cannot come from the field (the brief: "client checks length").
5. **A MusicBrainz answer announces its note** ("Nothing on setlist.fm by that name. 1 close match") instead of only "1 suggestion", so screen-reader users get the same warning the note line gives sighted Visitors.
6. **The popup's status lines and the MusicBrainz note sit outside the listbox**, and `aria-expanded` is `"true"` only when options exist: a listbox may hold only options.
7. **ArrowDown on a closed list highlights the first option**; when the list opens by itself after an answer, nothing is highlighted, so Enter still searches (today's flow).
8. **A highlighted option is shown by a full inset outline**, not a side bar or a pink fill (banned patterns), and hover only tints.
9. **The MusicBrainz origin travels with the pick, not in the URL**, so a shared or reloaded `/artists/:mbid` link never claims a MusicBrainz origin it can't know (AC-21).
10. **"No Setlists with songs yet" stays** when the empty page carries a name or the list ran out after Load more (AC-25): setlist.fm knew the Artist in those cases.
11. **The cache is the page's query cache for the visit** (keyed by the trimmed text, as typed), so retyping a text shows its answer without a request (AC-5); nothing is kept across visits.

## Open questions

- **Popup on the prefilled field before an edit (from the brief):** resolved — no; only after the Visitor edits the text (Decision 1, AC-22). Recommendation: accept.
- **The server never sends an Artist name on a Setlist page (PRD 0016), and setlist.fm also answers an empty page for an Artist it knows but who has no Setlists at all.** So every empty page 1 with `hasMore: false` shows the new "No Setlists on setlist.fm" wording, not only MusicBrainz picks; "No Setlists with songs yet" remains for the named and Load-more cases. Recommendation: accept — "setlist.fm has no Setlists for this Artist yet." is true in both cases, and the MusicBrainz sentence appears only when it applies.
- **Design amendment scope:** besides the four places the brief names (5.1, 8, new 5.1a, 6.2), the text above also amends 5.2 (MusicBrainz candidates line), 5.3 (unknown-Artist state) and 6.10 (live-region list), because those screens change too. Recommendation: apply all seven blocks.
