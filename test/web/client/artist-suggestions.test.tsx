// The Artist field as a combobox: Artist suggestions while the Visitor types (debounced, cancelled
// when stale, cached for the visit, silent on failure), the popup's states, keyboard and pointer
// use, picking a suggestion, the candidates screen, and the Setlist list of an Artist setlist.fm
// doesn't know.
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { LoaderCircle } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiCallError } from "../../../src/web/client/api/index.js";
import type { ArtistSetlistsResponse, ArtistSuggestionsResponse, ArtistsResponse } from "../../../src/web/shared/index.js";
import { deferred, fakeApi, type Deferred, type FakeApi } from "./fixtures/fake-api";
import {
  currentUrl,
  expectFocusOn,
  findByLine,
  getByLine,
  isBefore,
  linksTo,
  normalise,
  openApp,
  queryByLine,
  recordAnnouncements,
} from "./fixtures/dom";
import {
  MUSICBRAINZ_NOTE,
  MUSICBRAINZ_SENTENCE,
  NO_SUGGESTIONS_LINE,
  UNKNOWN_ARTIST_HEADING,
  UNKNOWN_ARTIST_LINE,
} from "./fixtures/suggestion-states";
import {
  ARCTIC_MONKEYS_MBID,
  NORDLYS_TRIO_MBID,
  PEARL_JAM_MBID,
  RADIOHEAD_MBID,
  THE_ARCTIC_MONKEYS_MBID,
  THE_NA_NAMES,
  arcticMonkeysCandidates,
  arcticMonkeysPage1,
  arctSuggestions,
  emptyPage,
  namedEmptyPage,
  noCandidates,
  noSuggestions,
  nordlysTrioPage,
  nordlysTrioSuggestions,
  pearlJamCandidates,
  radSuggestions,
  radiSuggestions,
  radioheadMusicBrainzCandidates,
  radioheadMusicBrainzSuggestions,
  theNaSuggestions,
  unknownArtistPage,
} from "./fixtures/values";

afterEach(() => {
  vi.useRealTimers();
});

const START_HEADING = "Hear the Setlist before the Show";

// ---------------------------------------------------------------- helpers

/** Opens the app on a fake clock that user-event and the debounce both follow. */
function open(answers: Partial<Parameters<typeof fakeApi>[0]> = {}, path = "/") {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const api = fakeApi(answers);
  const opened = openApp(api, path, { fakeTimers: true });
  return { api, ...opened };
}

/**
 * Opens the app on a fake clock that only moves when the test moves it (no drift from real time),
 * for pinning a timing edge to the millisecond. `waitFor` and user-event wait on a timer that never
 * fires on it, so the test types with `typeOnStillClock` and moves time with `tick`.
 */
function openOnStillClock(answers: Partial<Parameters<typeof fakeApi>[0]> = {}, path = "/") {
  vi.useFakeTimers();
  const api = fakeApi(answers);
  openApp(api, path, { fakeTimers: true });
  return { api };
}

/** The Visitor's text in the Artist input becomes `text` at this instant (a keystroke, no time passing). */
function typeOnStillClock(text: string): void {
  const input = combobox();
  act(() => {
    input.focus();
  });
  fireEvent.change(input, { target: { value: text } });
}

/** Moves the still clock on by exactly `ms` and lets everything it releases reach the screen. */
async function tick(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

/** Moves the fake clock on and lets the answers it releases reach the screen. */
async function wait(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

function combobox(): HTMLInputElement {
  return screen.getByRole("combobox", { name: "Artist" }) as HTMLInputElement;
}

function options(): HTMLElement[] {
  return screen.queryAllByRole("option");
}

function asked(api: FakeApi): string[] {
  return api.suggestArtists.mock.calls.map((call) => call[0]);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The options are exactly these Artists, in this order: the name on its own line, then the
 * disambiguation (if any) on a line of its own below it, and nothing else.
 */
function expectOptions(expected: Array<[string, string?]>): void {
  const shown = options();
  expect(shown).toHaveLength(expected.length);
  expected.forEach(([name, disambiguation], index) => {
    const option = shown[index];
    if (!option) throw new Error(`no option ${index}`);
    if (disambiguation === undefined) {
      expect(normalise(option.textContent)).toBe(name);
      return;
    }
    // The option holds just these two texts (its own layout puts the second line below the first).
    expect(normalise(option.textContent)).toMatch(new RegExp(`^${escapeRegExp(name)}\\s*${escapeRegExp(disambiguation)}$`));
    // Two separate elements, the name first: the disambiguation is never run into the name's line.
    const nameLine = getByLine(name, option);
    const disambiguationLine = getByLine(disambiguation, option);
    expect(nameLine).not.toBe(option);
    expect(disambiguationLine).not.toBe(option);
    expect(nameLine.contains(disambiguationLine)).toBe(false);
    expect(disambiguationLine.contains(nameLine)).toBe(false);
    expect(isBefore(nameLine, disambiguationLine)).toBe(true);
  });
}

const ARCT_OPTIONS: Array<[string, string?]> = [
  ["Arctic Monkeys", "English rock band from Sheffield"],
  ["The Arctic Monkeys", "1960s cover act"],
  ["Arctic Monkeys Tribute"],
];
const RADI_OPTIONS: Array<[string, string?]> = [["Radiohead", "English rock band"], ["Radio Moscow"]];

/** Exactly option `index` is highlighted (or none when null), and the input points at it. */
function expectHighlight(index: number | null): void {
  const shown = options();
  shown.forEach((option, i) => {
    expect(option.getAttribute("aria-selected")).toBe(i === index ? "true" : "false");
  });
  const input = combobox();
  if (index === null) {
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
  } else {
    const option = shown[index];
    if (!option) throw new Error(`no option ${index}`);
    expect(option.id).not.toBe("");
    expect(input.getAttribute("aria-activedescendant")).toBe(option.id);
  }
}

/** The popup shows nothing: no option, no status line, no note, and the input says it is closed. */
function expectPopupClosed(): void {
  expect(options()).toEqual([]);
  expect(queryByLine("Looking…")).toBeNull();
  expect(queryByLine(NO_SUGGESTIONS_LINE)).toBeNull();
  expect(queryByLine(MUSICBRAINZ_NOTE)).toBeNull();
  expect(combobox().getAttribute("aria-expanded")).toBe("false");
  expect(combobox().hasAttribute("aria-activedescendant")).toBe(false);
}

type Answer = () => ArtistSuggestionsResponse;

/** A suggestions fake answering by the asked name; any other name rejects (a silent failure). */
function byName(table: Record<string, Answer>) {
  return async (name: string): Promise<ArtistSuggestionsResponse> => {
    const answer = table[name];
    if (!answer) throw new Error(`fake API: no suggestions for "${name}"`);
    return answer();
  };
}

interface SuggestionCall {
  name: string;
  signal: AbortSignal | undefined;
  answer: Deferred<ArtistSuggestionsResponse>;
}

/**
 * Suggestions the test settles by hand. With `ignoreAbort`, a call keeps going after its signal is
 * aborted, so its late answer can still arrive (as a server that ignores the cancel would send it).
 */
function controlledSuggestions(options: { ignoreAbort?: boolean } = {}) {
  const calls: SuggestionCall[] = [];
  function call(index: number): SuggestionCall {
    const found = calls[index];
    if (!found) throw new Error(`no suggestions call ${index} (made: ${calls.map((c) => c.name).join(", ")})`);
    return found;
  }
  return {
    calls,
    suggestArtists(name: string, signal?: AbortSignal): Promise<ArtistSuggestionsResponse> {
      const answer = deferred<ArtistSuggestionsResponse>(options.ignoreAbort === true ? undefined : signal);
      calls.push({ name, signal, answer });
      return answer.promise;
    },
    call,
    async resolve(index: number, value: ArtistSuggestionsResponse) {
      await act(async () => {
        call(index).answer.resolve(value);
      });
    },
    async reject(index: number, error: unknown) {
      await act(async () => {
        call(index).answer.reject(error);
      });
    },
  };
}

/** Opens Start and shows the X1 list for "arct". */
async function startWithArctList(extra: Partial<Parameters<typeof fakeApi>[0]> = {}) {
  const opened = open({ suggestArtists: byName({ arct: arctSuggestions }), ...extra });
  await opened.user.type(combobox(), "arct");
  await wait(300);
  await waitFor(() => expect(options()).toHaveLength(3));
  return opened;
}

/** The drawing of an icon: its shapes' markup, whatever class, size or wrapper it carries. */
function shapesOf(svg: Element | undefined): string[] {
  return Array.from(svg?.children ?? []).map((shape) => shape.outerHTML);
}

/** The spinner icon's drawing (lucide's loader circle, the app's one loading icon). */
function spinnerShapes(): string[] {
  const holder = document.createElement("div");
  holder.innerHTML = renderToStaticMarkup(<LoaderCircle />);
  const shapes = shapesOf(holder.querySelector("svg") ?? undefined);
  if (shapes.length === 0) throw new Error("the spinner icon draws nothing");
  return shapes;
}

function never<T>(): Promise<T> {
  return deferred<T>().promise;
}

// ---------------------------------------------------------------- combobox

describe("the Artist combobox", () => {
  it("AC-1: on Start the Artist input is a closed list combobox that controls the suggestion list", async () => {
    open();
    await screen.findByRole("heading", { level: 1, name: START_HEADING });
    const input = combobox();
    expect(input).toBe(screen.getByLabelText("Artist"));
    expect(input.getAttribute("aria-autocomplete")).toBe("list");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.getAttribute("aria-controls") ?? "").toMatch(/\S/);
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("AC-1: the aria-controls id is the suggestion list's id once it shows", async () => {
    const { user } = open({ suggestArtists: byName({ arct: arctSuggestions }) });
    const controls = combobox().getAttribute("aria-controls");
    await user.type(combobox(), "arct");
    await wait(300);
    const listbox = await screen.findByRole("listbox", { name: "Artist suggestions" });
    expect(controls).not.toBeNull();
    expect(listbox.id).toBe(controls);
    expect(combobox().getAttribute("aria-controls")).toBe(controls);
  });

  it("AC-1: on the candidates screen the Artist input is the same combobox", async () => {
    open({ searchArtists: async () => arcticMonkeysCandidates() }, "/?artist=arctic%20monkeys");
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    const input = combobox();
    expect(input.value).toBe("arctic monkeys");
    expect(input.getAttribute("aria-autocomplete")).toBe("list");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.getAttribute("aria-controls") ?? "").toMatch(/\S/);
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("AC-1: the setlist.fm link input is not a combobox and typing in it asks for no suggestions", async () => {
    const { api, user } = open();
    const link = screen.getByLabelText("setlist.fm link");
    expect(link.getAttribute("role")).not.toBe("combobox");
    expect(screen.getAllByRole("combobox")).toEqual([combobox()]);
    await user.type(link, "https://www.setlist.fm");
    await wait(1000);
    expect(api.suggestArtists).not.toHaveBeenCalled();
    expect(options()).toEqual([]);
  });
});

// ---------------------------------------------------------------- when suggestions are asked for

describe("when suggestions are asked for", () => {
  it("AC-2: nothing is asked before 300 ms after the last keystroke, then exactly one request for the text", async () => {
    const { api, user } = open({ suggestArtists: byName({ arct: arctSuggestions }) });
    await user.type(combobox(), "arct");
    await wait(200);
    expect(api.suggestArtists).not.toHaveBeenCalled();
    await wait(150);
    expect(asked(api)).toEqual(["arct"]);
    await wait(1000);
    expect(asked(api)).toEqual(["arct"]);
  });

  it("AC-2: on a still clock, nothing is asked at 299 ms after the last keystroke and one request at 300 ms", async () => {
    const { api } = openOnStillClock({ suggestArtists: byName({ arct: arctSuggestions }) });
    typeOnStillClock("arct");
    await tick(299);
    expect(api.suggestArtists).not.toHaveBeenCalled();
    await tick(1);
    expect(asked(api)).toEqual(["arct"]);
    await tick(5000);
    expect(asked(api)).toEqual(["arct"]);
    expectOptions(ARCT_OPTIONS);
  });

  it("AC-2: the request is for the trimmed text", async () => {
    const { api, user } = open({ suggestArtists: byName({ arct: arctSuggestions }) });
    await user.type(combobox(), "  arct ");
    await wait(400);
    expect(asked(api)).toEqual(["arct"]);
    expect(combobox().value).toBe("  arct ");
  });

  it("AC-2: a burst of keystrokes under 300 ms apart sends one request, for the text after the last one", async () => {
    const { api, user } = open({ suggestArtists: byName({ arc: arctSuggestions }) });
    await user.type(combobox(), "a");
    await wait(200);
    await user.type(combobox(), "r");
    await wait(200);
    await user.type(combobox(), "c");
    await wait(200);
    expect(api.suggestArtists).not.toHaveBeenCalled();
    await wait(150);
    expect(asked(api)).toEqual(["arc"]);
  });

  it.each([
    ["one character", "U"],
    ["one character padded with spaces", " U "],
    ["one other character", "M"],
  ])("AC-3: %s asks for nothing and shows no popup", async (_kind, typed) => {
    const { api, user } = open({ suggestArtists: async () => arctSuggestions() });
    await user.type(combobox(), typed);
    await wait(1000);
    expect(api.suggestArtists).not.toHaveBeenCalled();
    expectPopupClosed();
  });

  it.each([["U2"], ["MØ"]])("AC-3: the two-character name %s is asked for", async (typed) => {
    const { api, user } = open({ suggestArtists: async () => noSuggestions() });
    await user.type(combobox(), typed);
    await wait(400);
    expect(asked(api)).toEqual([typed]);
  });

  it("AC-3: a pasted name of 201 characters asks for nothing and shows no popup", async () => {
    const { api, user } = open({ suggestArtists: async () => noSuggestions() });
    await user.click(combobox());
    await user.paste("a".repeat(201));
    await wait(1000);
    expect(api.suggestArtists).not.toHaveBeenCalled();
    expectPopupClosed();
  });

  it("AC-3: a pasted name of exactly 200 characters is asked for", async () => {
    const { api, user } = open({ suggestArtists: async () => noSuggestions() });
    await user.click(combobox());
    await user.paste("a".repeat(200));
    await wait(400);
    expect(asked(api)).toEqual(["a".repeat(200)]);
  });

  it("AC-3: a showing popup closes when the text drops under 2 characters", async () => {
    const { api, user } = await startWithArctList();
    await user.keyboard("{Backspace}{Backspace}{Backspace}");
    await wait(400);
    expectPopupClosed();
    expect(asked(api)).toEqual(["arct"]);
  });

  it("AC-3: a trailing or leading space leaves the trimmed text unchanged, so nothing is asked and the list stays", async () => {
    const { api, user } = await startWithArctList();
    await user.keyboard(" ");
    await wait(1000);
    expect(asked(api)).toEqual(["arct"]);
    expectOptions(ARCT_OPTIONS);
    await user.keyboard("{Home} ");
    await wait(1000);
    expect(combobox().value).toBe(" arct ");
    expect(asked(api)).toEqual(["arct"]);
    expectOptions(ARCT_OPTIONS);
    expect(combobox().getAttribute("aria-expanded")).toBe("true");
  });

  it("AC-4: a pending request is aborted when the text changes, and a late answer for the old text is never shown or announced", async () => {
    const suggestions = controlledSuggestions({ ignoreAbort: true });
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    const announcements = recordAnnouncements();
    await user.type(combobox(), "rad");
    await wait(300);
    expect(suggestions.calls.map((c) => c.name)).toEqual(["rad"]);
    await findByLine("Looking…");

    await user.type(combobox(), "i");
    await waitFor(() => expect(suggestions.call(0).signal?.aborted).toBe(true));
    await wait(300);
    expect(suggestions.calls.map((c) => c.name)).toEqual(["rad", "radi"]);

    await suggestions.resolve(0, radSuggestions());
    await wait(50);
    expect(options()).toEqual([]);
    getByLine("Looking…");
    expect(announcements).toEqual([]);

    await suggestions.resolve(1, radiSuggestions());
    await waitFor(() => expectOptions(RADI_OPTIONS));
    await waitFor(() => expect(announcements).toEqual(["2 suggestions"]));
  });

  it("AC-4: dropping under 2 characters aborts the pending request and sends none", async () => {
    const suggestions = controlledSuggestions({ ignoreAbort: true });
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    await user.type(combobox(), "ra");
    await wait(300);
    expect(suggestions.calls.map((c) => c.name)).toEqual(["ra"]);
    await user.keyboard("{Backspace}");
    expect(combobox().value).toBe("r");
    await waitFor(() => expect(suggestions.call(0).signal?.aborted).toBe(true));
    await wait(1000);
    expect(suggestions.calls).toHaveLength(1);
    await suggestions.resolve(0, radSuggestions());
    await wait(50);
    expectPopupClosed();
  });

  it("AC-4: submitting the form aborts the pending request", async () => {
    const suggestions = controlledSuggestions({ ignoreAbort: true });
    const { api, user } = open({ suggestArtists: suggestions.suggestArtists, searchArtists: () => never<ArtistsResponse>() });
    await user.type(combobox(), "arct");
    await wait(300);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(suggestions.call(0).signal?.aborted).toBe(true));
    expect(api.searchArtists.mock.calls.map((call) => call[0])).toEqual(["arct"]);
  });

  it("AC-4: picking a suggestion aborts the pending request", async () => {
    const suggestions = controlledSuggestions({ ignoreAbort: true });
    const { user } = open({ suggestArtists: suggestions.suggestArtists, getArtistSetlists: () => never<ArtistSetlistsResponse>() });
    await user.type(combobox(), "arct");
    await wait(300);
    await suggestions.resolve(0, arctSuggestions());
    await waitFor(() => expect(options()).toHaveLength(3));
    await user.type(combobox(), "i");
    await wait(300);
    expect(suggestions.calls.map((c) => c.name)).toEqual(["arct", "arcti"]);
    const option = options()[1];
    if (!option) throw new Error("no second option");
    await user.click(option);
    await waitFor(() => expect(currentUrl()).toBe(`/artists/${THE_ARCTIC_MONKEYS_MBID}`));
    await waitFor(() => expect(suggestions.call(1).signal?.aborted).toBe(true));
  });

  it("AC-4: leaving the screen aborts the pending request", async () => {
    const suggestions = controlledSuggestions({ ignoreAbort: true });
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    await user.type(combobox(), "arct");
    await wait(300);
    expect(suggestions.calls).toHaveLength(1);
    await user.click(screen.getByRole("link", { name: "Terms and Privacy" }));
    await waitFor(() => expect(currentUrl()).toBe("/terms"));
    await waitFor(() => expect(suggestions.call(0).signal?.aborted).toBe(true));
  });

  it("AC-4: after a late answer, going back to its text asks again; the newer list stays until that answer arrives", async () => {
    const suggestions = controlledSuggestions({ ignoreAbort: true });
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    await user.type(combobox(), "rad");
    await wait(300);
    await user.type(combobox(), "i");
    await wait(300);
    await suggestions.resolve(0, radSuggestions());
    await suggestions.resolve(1, radiSuggestions());
    await waitFor(() => expectOptions(RADI_OPTIONS));

    await user.keyboard("{Backspace}");
    await wait(300);
    expect(suggestions.calls.map((c) => c.name)).toEqual(["rad", "radi", "rad"]);
    expectOptions(RADI_OPTIONS);
    expect(queryByLine("Looking…")).toBeNull();
    await suggestions.resolve(2, radSuggestions());
    await waitFor(() => expectOptions([["Radiohead", "English rock band"]]));
  });

  it("AC-5: an answer shown earlier for a text is shown again without a new request, and announced again", async () => {
    const { api, user } = open({ suggestArtists: byName({ rad: radSuggestions, radi: radiSuggestions }) });
    const announcements = recordAnnouncements();
    await user.type(combobox(), "radi");
    await wait(300);
    await waitFor(() => expectOptions(RADI_OPTIONS));
    await user.keyboard("{Backspace}");
    await wait(300);
    await waitFor(() => expectOptions([["Radiohead", "English rock band"]]));
    expect(asked(api)).toEqual(["radi", "rad"]);

    await user.keyboard("i");
    await wait(300);
    await waitFor(() => expectOptions(RADI_OPTIONS));
    expect(asked(api)).toEqual(["radi", "rad"]);
    await waitFor(() => expect(announcements).toEqual(["2 suggestions", "1 suggestion", "2 suggestions"]));
  });

  it("AC-6: after RATE_LIMITED with a retry wait, nothing is asked until the wait has passed, then the next settled text is", async () => {
    const tooMany = new ApiCallError({
      code: "RATE_LIMITED", message: "Too many suggestions from here.", hint: "Wait a moment, then type again.", retryAfterSeconds: 30,
    });
    let calls = 0;
    const { api, user } = open({
      suggestArtists: async () => {
        calls += 1;
        if (calls === 1) throw tooMany;
        return arctSuggestions();
      },
    });
    await user.type(combobox(), "arct");
    await wait(300);
    expect(asked(api)).toEqual(["arct"]);
    expectPopupClosed();

    await user.type(combobox(), "i");
    await wait(1000);
    await wait(27_000);
    await user.type(combobox(), "c");
    await wait(400);
    expect(asked(api)).toEqual(["arct"]);

    await wait(2000);
    await user.type(combobox(), " m");
    await wait(400);
    expect(asked(api).at(-1)).toBe("arctic m");
    expect(asked(api).slice(0, 1)).toEqual(["arct"]);
    await waitFor(() => expect(options()).toHaveLength(3));
  });

  it.each([
    ["1 ms before 30 seconds", 29_999, ["arct"]],
    ["exactly 30 seconds", 30_000, ["arct", "arcti"]],
  ])("AC-6: on a still clock, a text that settles %s after a RATE_LIMITED with a 30 s retry wait is asked for only once the wait is over", async (_when, settlesAt, expected) => {
    const suggestions = controlledSuggestions();
    openOnStillClock({ suggestArtists: suggestions.suggestArtists });
    typeOnStillClock("arct");
    await tick(300);
    expect(suggestions.calls.map((c) => c.name)).toEqual(["arct"]);
    await suggestions.reject(0, new ApiCallError({
      code: "RATE_LIMITED", message: "Too many suggestions from here.", hint: "Wait a moment, then type again.", retryAfterSeconds: 30,
    }));
    await tick(0);
    const failedAt = Date.now();
    expectPopupClosed();

    // The next keystroke lands so that its text settles (300 ms later) at `settlesAt` after the failure.
    await tick(settlesAt - 300);
    typeOnStillClock("arcti");
    await tick(300);
    expect(Date.now() - failedAt).toBe(settlesAt);
    expect(suggestions.calls.map((c) => c.name)).toEqual(expected);
  });

  it("AC-6: an edit during the retry wait asks for nothing and leaves no list for an earlier text open", async () => {
    const tooMany = new ApiCallError({
      code: "RATE_LIMITED", message: "Too many suggestions from here.", hint: "Wait a moment, then type again.", retryAfterSeconds: 30,
    });
    const suggestions = controlledSuggestions();
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    await user.type(combobox(), "arct");
    await wait(300);
    await suggestions.resolve(0, arctSuggestions());
    await waitFor(() => expectOptions(ARCT_OPTIONS));

    await user.type(combobox(), "i");
    await wait(300);
    await suggestions.reject(1, tooMany);
    await wait(50);

    await user.type(combobox(), "c");
    await wait(300);
    await wait(1000);
    expect(suggestions.calls.map((c) => c.name)).toEqual(["arct", "arcti"]);
    expect(combobox().value).toBe("arctic");
    expectPopupClosed();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("AC-5: during a retry wait, going back to a text answered earlier shows its answer again without a request", async () => {
    const tooMany = new ApiCallError({
      code: "RATE_LIMITED", message: "Too many suggestions from here.", hint: "Wait a moment, then type again.", retryAfterSeconds: 30,
    });
    const suggestions = controlledSuggestions();
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    const announcements = recordAnnouncements({ repeats: true });
    await user.type(combobox(), "arct");
    await wait(300);
    await suggestions.resolve(0, arctSuggestions());
    await waitFor(() => expectOptions(ARCT_OPTIONS));

    await user.type(combobox(), "i");
    await wait(300);
    await suggestions.reject(1, tooMany);
    await wait(50);
    expectPopupClosed();

    await user.keyboard("{Backspace}");
    await wait(300);
    await waitFor(() => expectOptions(ARCT_OPTIONS));
    expect(combobox().value).toBe("arct");
    expect(screen.getByRole("listbox")).not.toBeNull();
    expect(combobox().getAttribute("aria-expanded")).toBe("true");
    expectHighlight(null);
    await wait(1000);
    expect(suggestions.calls.map((c) => c.name)).toEqual(["arct", "arcti"]);
    await waitFor(() => expect(announcements).toEqual(["3 suggestions", "3 suggestions"]));
  });

  it("AC-6: Search still searches during the retry wait", async () => {
    const tooMany = new ApiCallError({
      code: "RATE_LIMITED", message: "Too many suggestions from here.", hint: "Wait a moment, then type again.", retryAfterSeconds: 30,
    });
    const { api, user } = open({
      suggestArtists: async () => {
        throw tooMany;
      },
      searchArtists: async () => arcticMonkeysCandidates(),
    });
    await user.type(combobox(), "arct");
    await wait(300);
    await user.type(combobox(), "ic monkeys");
    await wait(1000);
    await user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    expect(api.searchArtists.mock.calls.map((call) => call[0])).toEqual(["arctic monkeys"]);
    expect(asked(api)).toEqual(["arct"]);
  });

  it("AC-6: after RATE_LIMITED without a retry wait, the next settled text is asked for as usual", async () => {
    const tooMany = new ApiCallError({
      code: "RATE_LIMITED", message: "Too many suggestions from here.", hint: "Wait a moment, then type again.",
    });
    let calls = 0;
    const { api, user } = open({
      suggestArtists: async () => {
        calls += 1;
        if (calls === 1) throw tooMany;
        return arctSuggestions();
      },
    });
    await user.type(combobox(), "arct");
    await wait(300);
    expectPopupClosed();
    await user.type(combobox(), "i");
    await wait(400);
    expect(asked(api)).toEqual(["arct", "arcti"]);
    await waitFor(() => expect(options()).toHaveLength(3));
  });
});

// ---------------------------------------------------------------- what the popup shows

describe("what the popup shows", () => {
  it("AC-7: while the first answer is pending the popup says Looking… with the spinner icon, and is not expanded", async () => {
    const suggestions = controlledSuggestions();
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    await user.type(combobox(), "arct");
    await wait(300);
    const line = await findByLine("Looking…");
    // One icon in the line, hidden from screen readers (the words say it), drawn as the spinner.
    const icons = line.querySelectorAll("svg");
    expect(icons).toHaveLength(1);
    const [icon] = Array.from(icons);
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    expect(shapesOf(icon)).toEqual(spinnerShapes());
    expect(combobox().getAttribute("aria-expanded")).toBe("false");
    expect(options()).toEqual([]);
  });

  it("AC-7: a list for an earlier text stays, with its options, until the new answer arrives", async () => {
    const suggestions = controlledSuggestions();
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    await user.type(combobox(), "arct");
    await wait(300);
    await suggestions.resolve(0, arctSuggestions());
    await waitFor(() => expectOptions(ARCT_OPTIONS));

    await user.type(combobox(), "i");
    await wait(300);
    expect(suggestions.calls.map((c) => c.name)).toEqual(["arct", "arcti"]);
    expectOptions(ARCT_OPTIONS);
    expect(queryByLine("Looking…")).toBeNull();
    expect(combobox().getAttribute("aria-expanded")).toBe("true");

    await suggestions.resolve(1, { artists: arctSuggestions().artists.slice(0, 1) });
    await waitFor(() => expectOptions([["Arctic Monkeys", "English rock band from Sheffield"]]));
  });

  it("AC-8: setlist.fm suggestions show as a listbox of options in the server's order, nothing highlighted", async () => {
    await startWithArctList();
    const listbox = screen.getByRole("listbox", { name: "Artist suggestions" });
    expectOptions(ARCT_OPTIONS);
    for (const option of options()) expect(listbox.contains(option)).toBe(true);
    expect(isBefore(combobox(), listbox)).toBe(true);
    expect(combobox().getAttribute("aria-expanded")).toBe("true");
    expectHighlight(null);
    const ids = options().map((option) => option.id);
    expect(ids.every((id) => id !== "")).toBe(true);
    expect(new Set(ids).size).toBe(3);
    expect(queryByLine(MUSICBRAINZ_NOTE)).toBeNull();
  });

  it("AC-8: options are not links or buttons and are not in the Tab order", async () => {
    await startWithArctList();
    for (const option of options()) {
      expect(option.tagName).not.toBe("A");
      expect(option.tagName).not.toBe("BUTTON");
      expect(option.querySelector("a, button, input, [tabindex]:not([tabindex='-1'])")).toBeNull();
      expect(option.tabIndex).toBeLessThan(0);
    }
    expect(linksTo("/artists/")).toEqual([]);
  });

  it("AC-8: eight suggestions show as eight options", async () => {
    const { user } = open({ suggestArtists: byName({ "the na": theNaSuggestions }) });
    await user.type(combobox(), "the na");
    await wait(300);
    await waitFor(() => expectOptions(THE_NA_NAMES.map((name) => [name])));
  });

  it("AC-9: a MusicBrainz answer shows the close-matches line directly above the listbox, outside it", async () => {
    const { user } = open({ suggestArtists: byName({ radiohed: radioheadMusicBrainzSuggestions }) });
    await user.type(combobox(), "radiohed");
    await wait(300);
    const note = await findByLine(MUSICBRAINZ_NOTE);
    const listbox = screen.getByRole("listbox", { name: "Artist suggestions" });
    expect(listbox.contains(note)).toBe(false);
    expect(note.closest("[role='option']")).toBeNull();
    expect(isBefore(combobox(), note)).toBe(true);
    expect(isBefore(note, listbox)).toBe(true);
    // Directly above: nothing stands between the note and the list.
    expect(note.nextElementSibling).toBe(listbox);
    expectOptions([["Radiohead", "English rock band"]]);
    expect(combobox().getAttribute("aria-expanded")).toBe("true");
    expectHighlight(null);
  });

  it("AC-10: an empty answer shows the no-suggestions line, no option, and is not expanded", async () => {
    const { user } = open({ suggestArtists: byName({ xq: noSuggestions }) });
    await user.type(combobox(), "xq");
    await wait(300);
    await findByLine(NO_SUGGESTIONS_LINE);
    expect(options()).toEqual([]);
    expect(combobox().getAttribute("aria-expanded")).toBe("false");
    expect(queryByLine("Looking…")).toBeNull();
  });

  // Each test builds its own failure, so no error object is shared between tests.
  const FAILURES: Array<[string, () => unknown]> = [
    ["RATE_LIMITED", () => new ApiCallError({
      code: "RATE_LIMITED", message: "Too many suggestions from here.", hint: "Wait a moment, then type again.", retryAfterSeconds: 30,
    })],
    ["UPSTREAM_UNAVAILABLE", () => new ApiCallError({
      code: "UPSTREAM_UNAVAILABLE", message: "setlist.fm isn't answering right now.", hint: "Try again in a minute.",
    })],
    ["INTERNAL", () => new ApiCallError({ code: "INTERNAL", message: "Something went wrong on our side.", hint: "Please try again in a minute." })],
    ["NOT_FOUND", () => new ApiCallError({ code: "NOT_FOUND", message: "Page not found." })],
    ["INVALID_INPUT", () => new ApiCallError({ code: "INVALID_INPUT", message: "That Artist name is too short." })],
    ["a client error (no answer)", () => new ApiCallError({
      code: "UPSTREAM_UNAVAILABLE", message: "Playset isn't answering right now.", hint: "Check your connection and try again in a minute.",
    })],
    ["a plain rejection", () => new Error("fake API: unexpected suggestArtists call")],
  ];

  it.each(FAILURES)("AC-11: a request failing with %s closes the popup silently and Search still works", async (_kind, failure) => {
    const error = failure();
    const suggestions = controlledSuggestions();
    const { api, user } = open({ suggestArtists: suggestions.suggestArtists, searchArtists: async () => arcticMonkeysCandidates() });
    const announcements = recordAnnouncements();
    await user.type(combobox(), "arct");
    await wait(300);
    await findByLine("Looking…");
    await suggestions.reject(0, error);
    await wait(50);

    expectPopupClosed();
    expect(screen.queryAllByRole("alert")).toEqual([]);
    if (error instanceof Error) expect(normalise(document.body.textContent)).not.toContain(error.message);
    expect(announcements).toEqual([]);
    expect(document.activeElement).toBe(combobox());
    expect(combobox().value).toBe("arct");
    expect(combobox().getAttribute("aria-invalid")).not.toBe("true");

    await user.keyboard("{Enter}");
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    expect(api.searchArtists.mock.calls.map((call) => call[0])).toEqual(["arct"]);
  });

  it("AC-11: a failure removes a list shown for an earlier text", async () => {
    const suggestions = controlledSuggestions();
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    await user.type(combobox(), "arct");
    await wait(300);
    await suggestions.resolve(0, arctSuggestions());
    await waitFor(() => expect(options()).toHaveLength(3));
    await user.type(combobox(), "i");
    await wait(300);
    await suggestions.reject(1, new ApiCallError({
      code: "UPSTREAM_UNAVAILABLE", message: "setlist.fm isn't answering right now.", hint: "Try again in a minute.",
    }));
    await wait(50);
    expectPopupClosed();
    expect(document.activeElement).toBe(combobox());
    expect(combobox().value).toBe("arcti");
  });

  it.each([
    ["one setlist.fm suggestion", "rad", radSuggestions, "1 suggestion"],
    ["three setlist.fm suggestions", "arct", arctSuggestions, "3 suggestions"],
    ["eight setlist.fm suggestions", "the na", theNaSuggestions, "8 suggestions"],
    ["one MusicBrainz close match", "radiohed", radioheadMusicBrainzSuggestions, "Nothing on setlist.fm by that name. 1 close match"],
    [
      "two MusicBrainz close matches",
      "radiohed",
      (): ArtistSuggestionsResponse => ({
        artists: [
          ...radioheadMusicBrainzSuggestions().artists,
          ...nordlysTrioSuggestions().artists,
        ],
      }),
      "Nothing on setlist.fm by that name. 2 close matches",
    ],
    ["no suggestions", "xq", noSuggestions, "No suggestions"],
  ])("AC-12: %s is announced once", async (_kind, typed, answer, announcement) => {
    const { user } = open({ suggestArtists: byName({ [typed]: answer }) });
    const announcements = recordAnnouncements();
    await user.type(combobox(), typed);
    expect(announcements).toEqual([]);
    await wait(300);
    await waitFor(() => expect(announcements).toEqual([announcement]));
    await wait(1000);
    expect(announcements).toEqual([announcement]);
  });

  it("AC-12: keystrokes and Looking… announce nothing", async () => {
    const suggestions = controlledSuggestions();
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    const announcements = recordAnnouncements();
    await user.type(combobox(), "arct");
    await wait(300);
    await findByLine("Looking…");
    await wait(500);
    expect(announcements).toEqual([]);
  });

  it("AC-13: focus stays in the input and Search keeps its label through every popup state", async () => {
    const suggestions = controlledSuggestions();
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    await user.type(combobox(), "arct");
    await wait(300);
    await findByLine("Looking…");
    expect(document.activeElement).toBe(combobox());
    screen.getByRole("button", { name: "Search" });

    await suggestions.resolve(0, arctSuggestions());
    await waitFor(() => expect(options()).toHaveLength(3));
    expect(document.activeElement).toBe(combobox());
    screen.getByRole("button", { name: "Search" });

    await user.type(combobox(), "{Backspace}{Backspace}{Backspace}");
    await wait(300);
    expectPopupClosed();
    expect(document.activeElement).toBe(combobox());
    await user.keyboard("rc");
    expect(combobox().value).toBe("arc");
  });

  it("AC-13: a single suggestion equal to the typed text is never picked by itself", async () => {
    const single = (): ArtistSuggestionsResponse => ({
      artists: [{ name: "Radiohead", mbid: RADIOHEAD_MBID, disambiguation: "English rock band", source: "setlistfm" }],
    });
    const { api, user } = open({ suggestArtists: byName({ Radiohead: single }) });
    await user.type(combobox(), "Radiohead");
    await wait(300);
    await waitFor(() => expect(options()).toHaveLength(1));
    await wait(2000);
    expect(currentUrl()).toBe("/");
    expect(api.getArtistSetlists).not.toHaveBeenCalled();
    expect(api.searchArtists).not.toHaveBeenCalled();
    expectHighlight(null);
  });
});

// ---------------------------------------------------------------- keyboard

describe("keyboard", () => {
  it("AC-14: ArrowDown and ArrowUp move the highlight with wrapping, keeping focus and text", async () => {
    const { user } = await startWithArctList();
    await user.keyboard("{ArrowDown}");
    expectHighlight(0);
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expectHighlight(2);
    await user.keyboard("{ArrowDown}");
    expectHighlight(0);
    await user.keyboard("{ArrowUp}");
    expectHighlight(2);
    await user.keyboard("{ArrowUp}");
    expectHighlight(1);
    expect(document.activeElement).toBe(combobox());
    expect(combobox().value).toBe("arct");
  });

  it("AC-14: ArrowUp with nothing highlighted moves to the last option", async () => {
    const { user } = await startWithArctList();
    await user.keyboard("{ArrowUp}");
    expectHighlight(2);
  });

  it("AC-14: moving the highlight brings the highlighted option into view", async () => {
    // Focus stays in the input, so the browser never scrolls to the highlighted option by itself;
    // a long list on a small screen would hide it below the fold. jsdom has no layout, so the test
    // watches the request to scroll instead of a scroll position.
    const proto = Element.prototype as { scrollIntoView?: Element["scrollIntoView"] };
    const hadOwn = Object.prototype.hasOwnProperty.call(proto, "scrollIntoView");
    const original = proto.scrollIntoView;
    const scrolled: Array<{ element: Element; options: unknown }> = [];
    proto.scrollIntoView = function (this: Element, options?: boolean | ScrollIntoViewOptions) {
      scrolled.push({ element: this, options });
    };
    try {
      const { user } = await startWithArctList();
      // Answers arriving and the pointer resting on an option move nothing by keyboard: no scroll.
      await user.hover(screen.getByRole("option", { name: /^The Arctic Monkeys/ }));
      expect(scrolled).toEqual([]);

      await user.keyboard("{ArrowDown}");
      expectHighlight(0);
      const first = screen.getByRole("option", { name: /^Arctic Monkeys\s*English rock band/ });
      expect(scrolled.at(-1)).toEqual({ element: first, options: { block: "nearest" } });

      scrolled.length = 0;
      await user.keyboard("{ArrowUp}");
      expectHighlight(2);
      const last = screen.getByRole("option", { name: /^Arctic Monkeys Tribute$/ });
      expect(scrolled.at(-1)).toEqual({ element: last, options: { block: "nearest" } });
      expect(scrolled.every((call) => call.element === last)).toBe(true);
    } finally {
      if (hadOwn && original) proto.scrollIntoView = original;
      else delete proto.scrollIntoView;
    }
  });

  it("AC-14: an edit removes the highlight while the list waits for the new answer", async () => {
    const suggestions = controlledSuggestions();
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    await user.type(combobox(), "arct");
    await wait(300);
    await suggestions.resolve(0, arctSuggestions());
    await waitFor(() => expect(options()).toHaveLength(3));
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expectHighlight(1);
    await user.keyboard("i");
    expectHighlight(null);
    await wait(300);
    expect(suggestions.calls.map((c) => c.name)).toEqual(["arct", "arcti"]);
    expectOptions(ARCT_OPTIONS);
  });

  it("AC-14: a highlight made on the earlier list while the new answer is pending does not carry over to a different answer", async () => {
    const suggestions = controlledSuggestions();
    const { api, user } = open({ suggestArtists: suggestions.suggestArtists, searchArtists: async () => arcticMonkeysCandidates() });
    await user.type(combobox(), "arct");
    await wait(300);
    await suggestions.resolve(0, arctSuggestions());
    await waitFor(() => expectOptions(ARCT_OPTIONS));

    await user.type(combobox(), "i");
    await wait(300);
    expect(suggestions.calls.map((c) => c.name)).toEqual(["arct", "arcti"]);
    expectOptions(ARCT_OPTIONS);
    await user.keyboard("{ArrowDown}");

    await suggestions.resolve(1, { artists: arctSuggestions().artists.slice(1) });
    await waitFor(() => expectOptions(ARCT_OPTIONS.slice(1)));
    expectHighlight(null);

    await user.keyboard("{Enter}");
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    expect(api.searchArtists.mock.calls.map((call) => call[0])).toEqual(["arcti"]);
    expect(currentUrl()).toBe("/?artist=arcti");
  });

  it("AC-15: after Escape, ArrowDown shows the list again with the first option highlighted", async () => {
    const { api, user } = await startWithArctList();
    await user.keyboard("{ArrowDown}{ArrowDown}{Escape}");
    expectPopupClosed();
    await user.keyboard("{ArrowDown}");
    expectOptions(ARCT_OPTIONS);
    expect(combobox().getAttribute("aria-expanded")).toBe("true");
    expectHighlight(0);
    expect(asked(api)).toEqual(["arct"]);
  });

  it("AC-15: after a click outside, ArrowDown shows the list again with the first option highlighted", async () => {
    const { user } = await startWithArctList();
    await user.click(screen.getByRole("heading", { level: 1, name: START_HEADING }));
    expectPopupClosed();
    await user.click(combobox());
    await user.keyboard("{ArrowDown}");
    expectOptions(ARCT_OPTIONS);
    expectHighlight(0);
  });

  it("AC-15: ArrowDown changes nothing after an empty answer", async () => {
    const { user } = open({ suggestArtists: byName({ xq: noSuggestions }) });
    await user.type(combobox(), "xq");
    await wait(300);
    await findByLine(NO_SUGGESTIONS_LINE);
    await user.keyboard("{ArrowDown}");
    expect(options()).toEqual([]);
    expect(combobox().getAttribute("aria-expanded")).toBe("false");
    expect(combobox().hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("AC-15: ArrowDown changes nothing after a failure", async () => {
    const { user } = open({ suggestArtists: async () => Promise.reject(new Error("fake API: unexpected suggestArtists call")) });
    await user.type(combobox(), "arct");
    await wait(400);
    await user.keyboard("{ArrowDown}");
    expectPopupClosed();
  });

  it("AC-15: ArrowDown changes nothing while the first answer is pending", async () => {
    const suggestions = controlledSuggestions();
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    await user.type(combobox(), "arct");
    await wait(300);
    await findByLine("Looking…");
    await user.keyboard("{ArrowDown}");
    expect(options()).toEqual([]);
    expect(combobox().getAttribute("aria-expanded")).toBe("false");
    expect(combobox().hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("AC-15: ArrowDown changes nothing when the text is under 2 characters, even after an earlier list", async () => {
    const { user } = await startWithArctList();
    await user.keyboard("{Backspace}{Backspace}{Backspace}");
    await wait(300);
    await user.keyboard("{ArrowDown}");
    expectPopupClosed();
  });

  it("AC-16: Enter on a highlighted option picks it and sends no Artist search", async () => {
    const { api, user } = open({
      suggestArtists: byName({ radiohed: radioheadMusicBrainzSuggestions }),
      getArtistSetlists: () => never<ArtistSetlistsResponse>(),
    });
    await user.type(combobox(), "radiohed");
    await wait(300);
    await waitFor(() => expect(options()).toHaveLength(1));
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(currentUrl()).toBe(`/artists/${RADIOHEAD_MBID}`));
    expect(api.searchArtists).not.toHaveBeenCalled();
  });

  it("AC-16: Enter with the list showing but nothing highlighted submits the form and closes the popup", async () => {
    const { api, user } = await startWithArctList({ searchArtists: async () => arcticMonkeysCandidates() });
    await user.keyboard("{Enter}");
    await waitFor(() => expect(currentUrl()).toBe("/?artist=arct"));
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    expect(api.searchArtists.mock.calls.map((call) => call[0])).toEqual(["arct"]);
    expectPopupClosed();
    await wait(1000);
    expectPopupClosed();
    expect(asked(api)).toEqual(["arct"]);
  });

  it("AC-16: Enter while Looking… submits, aborts the pending request and shows no popup afterwards", async () => {
    const suggestions = controlledSuggestions({ ignoreAbort: true });
    const { api, user } = open({ suggestArtists: suggestions.suggestArtists, searchArtists: async () => arcticMonkeysCandidates() });
    await user.type(combobox(), "arct");
    await wait(300);
    await findByLine("Looking…");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(suggestions.call(0).signal?.aborted).toBe(true));
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    await suggestions.resolve(0, arctSuggestions());
    await wait(1000);
    expectPopupClosed();
    expect(suggestions.calls).toHaveLength(1);
    expect(api.searchArtists.mock.calls.map((call) => call[0])).toEqual(["arct"]);
  });

  it("AC-16: Enter with the no-suggestions line submits the search as today", async () => {
    const { api, user } = open({ suggestArtists: byName({ xq: noSuggestions }), searchArtists: async () => noCandidates() });
    await user.type(combobox(), "xq");
    await wait(300);
    await findByLine(NO_SUGGESTIONS_LINE);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(currentUrl()).toBe("/?artist=xq"));
    expect(api.searchArtists.mock.calls.map((call) => call[0])).toEqual(["xq"]);
    await screen.findByRole("heading", { level: 1, name: "No Artist found — check spelling" });
    expect(queryByLine(NO_SUGGESTIONS_LINE)).toBeNull();
  });

  it("AC-16: Enter within 300 ms of typing searches and never asks for suggestions for that text", async () => {
    const { api, user } = open({ searchArtists: () => never<ArtistsResponse>(), suggestArtists: async () => radiSuggestions() });
    await user.type(combobox(), "radio h{Enter}");
    expect(api.searchArtists.mock.calls.map((call) => call[0])).toEqual(["radio h"]);
    await wait(1000);
    expect(api.suggestArtists).not.toHaveBeenCalled();
    expectPopupClosed();
  });

  it("AC-17: Escape closes the popup and keeps the text; a second Escape keeps it too", async () => {
    const { user } = await startWithArctList();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    await user.keyboard("{Escape}");
    expectPopupClosed();
    expect(combobox().value).toBe("arct");
    await user.keyboard("{Escape}");
    expect(combobox().value).toBe("arct");
    expectPopupClosed();
    expect(document.activeElement).toBe(combobox());
  });

  it("AC-17: Escape closes the no-suggestions line too", async () => {
    const { user } = open({ suggestArtists: byName({ xq: noSuggestions }) });
    await user.type(combobox(), "xq");
    await wait(300);
    await findByLine(NO_SUGGESTIONS_LINE);
    await user.keyboard("{Escape}");
    expectPopupClosed();
    expect(combobox().value).toBe("xq");
  });

  it("AC-17: after Escape a pending answer arriving keeps the popup closed; ArrowDown then shows it", async () => {
    const suggestions = controlledSuggestions();
    const { user } = open({ suggestArtists: suggestions.suggestArtists });
    await user.type(combobox(), "arct");
    await wait(300);
    await suggestions.resolve(0, arctSuggestions());
    await waitFor(() => expect(options()).toHaveLength(3));
    await user.type(combobox(), "i");
    await wait(300);
    await user.keyboard("{Escape}");
    expectPopupClosed();
    await suggestions.resolve(1, radiSuggestions());
    await wait(500);
    expectPopupClosed();
    await user.keyboard("{ArrowDown}");
    expectOptions(RADI_OPTIONS);
    expectHighlight(0);
  });

  it("AC-17: after Escape an edit opens the popup again as usual", async () => {
    const { api, user } = open({ suggestArtists: byName({ arct: arctSuggestions, arcti: radiSuggestions }) });
    await user.type(combobox(), "arct");
    await wait(300);
    await waitFor(() => expect(options()).toHaveLength(3));
    await user.keyboard("{Escape}");
    await wait(1000);
    expectPopupClosed();
    await user.keyboard("i");
    await wait(300);
    await waitFor(() => expectOptions(RADI_OPTIONS));
    expect(asked(api)).toEqual(["arct", "arcti"]);
  });

  it("AC-18: Tab closes the popup without a pick and moves focus to Search", async () => {
    const { api, user } = await startWithArctList();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Search" }));
    expectPopupClosed();
    expect(currentUrl()).toBe("/");
    expect(combobox().value).toBe("arct");
    expect(api.getArtistSetlists).not.toHaveBeenCalled();
    expect(api.searchArtists).not.toHaveBeenCalled();
  });

  it("AC-18: Home and End move the caret and never change the highlight", async () => {
    const { user } = await startWithArctList();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expectHighlight(1);
    await user.keyboard("{Home}");
    expect(combobox().selectionStart).toBe(0);
    expectHighlight(1);
    await user.keyboard("{End}");
    expect(combobox().selectionStart).toBe(4);
    expectHighlight(1);
    expect(combobox().value).toBe("arct");
  });
});

// ---------------------------------------------------------------- pointer

describe("pointer", () => {
  it("AC-19: clicking an option picks it", async () => {
    const { api, user } = await startWithArctList({ getArtistSetlists: () => never<ArtistSetlistsResponse>() });
    await user.click(screen.getByRole("option", { name: /^The Arctic Monkeys/ }));
    await waitFor(() => expect(currentUrl()).toBe(`/artists/${THE_ARCTIC_MONKEYS_MBID}`));
    await screen.findByRole("heading", { level: 1, name: "The Arctic Monkeys" });
    expect(api.searchArtists).not.toHaveBeenCalled();
  });

  it("AC-19: tapping an option on a touch screen picks it", async () => {
    const { api, user } = await startWithArctList({ getArtistSetlists: () => never<ArtistSetlistsResponse>() });
    const option = screen.getByRole("option", { name: /^The Arctic Monkeys/ });
    await user.pointer({ keys: "[TouchA]", target: option });
    await waitFor(() => expect(currentUrl()).toBe(`/artists/${THE_ARCTIC_MONKEYS_MBID}`));
    await screen.findByRole("heading", { level: 1, name: "The Arctic Monkeys" });
    expect(api.searchArtists).not.toHaveBeenCalled();
  });

  it("AC-19: pressing on an option keeps focus in the input and the list open until the press ends, which picks it", async () => {
    const { api, user } = await startWithArctList({ getArtistSetlists: () => never<ArtistSetlistsResponse>() });
    const option = screen.getByRole("option", { name: /^The Arctic Monkeys/ });
    // A real pointer presses before it releases: the press must not blur the input and close the list first.
    await user.pointer({ keys: "[MouseLeft>]", target: option });
    expect(document.activeElement).toBe(combobox());
    expectOptions(ARCT_OPTIONS);
    expect(combobox().getAttribute("aria-expanded")).toBe("true");
    expect(currentUrl()).toBe("/");

    await user.pointer({ keys: "[/MouseLeft]", target: option });
    await waitFor(() => expect(currentUrl()).toBe(`/artists/${THE_ARCTIC_MONKEYS_MBID}`));
    await screen.findByRole("heading", { level: 1, name: "The Arctic Monkeys" });
    expect(api.searchArtists).not.toHaveBeenCalled();
  });

  it("AC-19: clicking outside the input and popup closes it without a pick", async () => {
    const { api, user } = await startWithArctList();
    await user.click(screen.getByRole("heading", { level: 1, name: START_HEADING }));
    expectPopupClosed();
    expect(currentUrl()).toBe("/");
    expect(combobox().value).toBe("arct");
    expect(api.getArtistSetlists).not.toHaveBeenCalled();
  });

  it("AC-19: clicking Search with the list showing closes it and submits the form", async () => {
    const { api, user } = await startWithArctList({ searchArtists: async () => arcticMonkeysCandidates() });
    await user.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    expect(api.searchArtists.mock.calls.map((call) => call[0])).toEqual(["arct"]);
    expectPopupClosed();
  });
});

// ---------------------------------------------------------------- picking

describe("picking", () => {
  it("AC-20: a pick opens the Setlist list headed with the picked name while page 1 loads, focused, and titled", async () => {
    const { api, user } = open({
      suggestArtists: byName({ radiohed: radioheadMusicBrainzSuggestions }),
      getArtistSetlists: () => never<ArtistSetlistsResponse>(),
    });
    await user.type(combobox(), "radiohed");
    await wait(300);
    await waitFor(() => expect(options()).toHaveLength(1));
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(currentUrl()).toBe(`/artists/${RADIOHEAD_MBID}`));
    const title = () => screen.getByRole("heading", { level: 1, name: "Radiohead" });
    await screen.findByRole("heading", { level: 1, name: "Radiohead" });
    getByLine("Loading Setlists…");
    await expectFocusOn(title);
    await waitFor(() => expect(document.title).toBe("Radiohead – Setlists – Playset"));
    expect(api.getArtistSetlists.mock.calls[0]?.slice(0, 2)).toEqual([RADIOHEAD_MBID, 1]);
    expect(api.searchArtists).not.toHaveBeenCalled();
  });

  it("AC-20: Back after a pick on Start returns to the Start screen", async () => {
    const { user } = open({
      suggestArtists: byName({ radiohed: radioheadMusicBrainzSuggestions }),
      getArtistSetlists: () => never<ArtistSetlistsResponse>(),
    });
    await user.type(combobox(), "radiohed");
    await wait(300);
    await waitFor(() => expect(options()).toHaveLength(1));
    await user.keyboard("{ArrowDown}{Enter}");
    await screen.findByRole("heading", { level: 1, name: "Radiohead" });
    await act(async () => window.history.back());
    await screen.findByRole("heading", { level: 1, name: START_HEADING });
    expect(currentUrl()).toBe("/");
  });

  it("AC-20: Back after a pick on the candidates screen shows the same candidates without a new search", async () => {
    const { api, user } = open(
      {
        searchArtists: async () => arcticMonkeysCandidates(),
        suggestArtists: byName({ radiohed: radioheadMusicBrainzSuggestions }),
        getArtistSetlists: () => never<ArtistSetlistsResponse>(),
      },
      "/?artist=arctic%20monkeys",
    );
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    await user.clear(combobox());
    await user.type(combobox(), "radiohed");
    await wait(300);
    await waitFor(() => expect(options()).toHaveLength(1));
    await user.click(screen.getByRole("option", { name: /^Radiohead/ }));
    await waitFor(() => expect(currentUrl()).toBe(`/artists/${RADIOHEAD_MBID}`));
    await screen.findByRole("heading", { level: 1, name: "Radiohead" });

    await act(async () => window.history.back());
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    expect(currentUrl()).toBe("/?artist=arctic%20monkeys");
    getByLine('3 Artists found for "arctic monkeys"');
    expect(api.searchArtists).toHaveBeenCalledTimes(1);
  });

  it("AC-21: a MusicBrainz suggestion's pick tells the Setlist list the Artist was found on MusicBrainz", async () => {
    const { user } = open({
      suggestArtists: byName({ "nordlys trio": nordlysTrioSuggestions }),
      getArtistSetlists: async () => nordlysTrioPage(),
    });
    await user.type(combobox(), "nordlys trio");
    await wait(300);
    await waitFor(() => expect(options()).toHaveLength(1));
    await user.keyboard("{ArrowDown}{Enter}");
    await screen.findByRole("heading", { level: 2, name: UNKNOWN_ARTIST_HEADING });
    await findByLine(MUSICBRAINZ_SENTENCE);
  });

  it("AC-21: a MusicBrainz candidate's pick tells the Setlist list the Artist was found on MusicBrainz", async () => {
    const { user } = open(
      { searchArtists: async () => radioheadMusicBrainzCandidates(), getArtistSetlists: async () => unknownArtistPage(RADIOHEAD_MBID) },
      "/?artist=radiohed",
    );
    await user.click(await screen.findByRole("link", { name: /^Radiohead/ }));
    await screen.findByRole("heading", { level: 2, name: UNKNOWN_ARTIST_HEADING });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Radiohead");
    await findByLine(MUSICBRAINZ_SENTENCE);
  });

  it("AC-21: a setlist.fm suggestion's pick carries no MusicBrainz origin", async () => {
    const { user } = await startWithArctList({ getArtistSetlists: async () => unknownArtistPage(ARCTIC_MONKEYS_MBID) });
    await user.click(screen.getByRole("option", { name: /^Arctic Monkeys\s*English/ }));
    await screen.findByRole("heading", { level: 2, name: UNKNOWN_ARTIST_HEADING });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Arctic Monkeys");
    expect(queryByLine(MUSICBRAINZ_SENTENCE)).toBeNull();
    expect(normalise(document.body.textContent)).not.toContain("MusicBrainz");
  });

  // What this can prove: the MusicBrainz origin is not in the URL, so the same address opened afresh
  // (a shared link, a new tab) carries none. A real browser reload keeps the page's history state;
  // jsdom can't model that, and the MusicBrainz sentence would still be true after it.
  it("AC-21: after a MusicBrainz pick, the Setlist list's URL opened afresh carries no MusicBrainz origin", async () => {
    const { user } = open({
      suggestArtists: byName({ "nordlys trio": nordlysTrioSuggestions }),
      getArtistSetlists: async () => nordlysTrioPage(),
    });
    await user.type(combobox(), "nordlys trio");
    await wait(300);
    await waitFor(() => expect(options()).toHaveLength(1));
    await user.click(screen.getByRole("option", { name: /^Nordlys Trio/ }));
    await findByLine(MUSICBRAINZ_SENTENCE);
    const url = currentUrl();
    expect(url).toBe(`/artists/${NORDLYS_TRIO_MBID}`);

    cleanup();
    openApp(fakeApi({ getArtistSetlists: async () => nordlysTrioPage() }), url, { fakeTimers: true });
    await screen.findByRole("heading", { level: 2, name: UNKNOWN_ARTIST_HEADING });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Artist");
    expect(queryByLine(MUSICBRAINZ_SENTENCE)).toBeNull();
  });
});

// ---------------------------------------------------------------- candidates screen

describe("candidates screen", () => {
  it("AC-22: the prefilled field asks for nothing and shows no popup until the Visitor edits it", async () => {
    const { api, user } = open(
      { searchArtists: async () => arcticMonkeysCandidates(), suggestArtists: async () => arctSuggestions() },
      "/?artist=arctic%20monkeys",
    );
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    expect(combobox().value).toBe("arctic monkeys");
    await wait(1000);
    expect(api.suggestArtists).not.toHaveBeenCalled();
    expectPopupClosed();

    await user.type(combobox(), "x");
    await wait(200);
    expect(api.suggestArtists).not.toHaveBeenCalled();
    await wait(150);
    expect(asked(api)).toEqual(["arctic monkeysx"]);
    await waitFor(() => expectOptions(ARCT_OPTIONS));
  });

  it("AC-22: No Artist found's prefilled field asks for nothing until an edit", async () => {
    const { api, user } = open({ searchArtists: async () => noCandidates(), suggestArtists: async () => noSuggestions() }, "/?artist=xq");
    await screen.findByRole("heading", { level: 1, name: "No Artist found — check spelling" });
    await wait(1000);
    expect(api.suggestArtists).not.toHaveBeenCalled();
    expectPopupClosed();
    await user.type(combobox(), "z");
    await wait(400);
    expect(asked(api)).toEqual(["xqz"]);
  });

  it("AC-22: the candidates reached by Back ask for nothing until an edit", async () => {
    const { api, user } = open(
      {
        searchArtists: async () => arcticMonkeysCandidates(),
        suggestArtists: async () => arctSuggestions(),
        getArtistSetlists: async () => arcticMonkeysPage1(),
      },
      "/?artist=arctic%20monkeys",
    );
    await user.click(await screen.findByRole("link", { name: /^Arctic Monkeys\s*English/ }));
    await screen.findByRole("heading", { level: 1, name: "Arctic Monkeys" });
    await act(async () => window.history.back());
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    await wait(1000);
    expect(api.suggestArtists).not.toHaveBeenCalled();
    expectPopupClosed();
  });

  it("AC-22: the candidates screen's field picks a suggestion like Start does", async () => {
    const { api, user } = open(
      {
        searchArtists: async () => arcticMonkeysCandidates(),
        suggestArtists: byName({ radiohed: radioheadMusicBrainzSuggestions }),
        getArtistSetlists: () => never<ArtistSetlistsResponse>(),
      },
      "/?artist=arctic%20monkeys",
    );
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    await user.clear(combobox());
    await user.type(combobox(), "radiohed");
    await wait(300);
    await findByLine(MUSICBRAINZ_NOTE);
    await user.keyboard("{ArrowDown}");
    expectHighlight(0);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(currentUrl()).toBe(`/artists/${RADIOHEAD_MBID}`));
    expect(api.searchArtists).toHaveBeenCalledTimes(1);
  });

  it("AC-23: a MusicBrainz search answer shows the close-matches line between the count and the list, never auto-picked", async () => {
    const { api } = open({ searchArtists: async () => radioheadMusicBrainzCandidates() }, "/?artist=radiohed");
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    const count = getByLine('1 Artist found for "radiohed"');
    const note = getByLine(MUSICBRAINZ_NOTE);
    const candidates = linksTo("/artists/");
    expect(candidates.map((a) => a.getAttribute("href"))).toEqual([`/artists/${RADIOHEAD_MBID}`]);
    const [radiohead] = candidates;
    if (!radiohead) throw new Error("one candidate expected");
    expect(normalise(radiohead.textContent)).toMatch(/^Radiohead\s*English rock band$/);
    expect(isBefore(count, note)).toBe(true);
    expect(isBefore(note, radiohead)).toBe(true);
    expect(radiohead.closest("ol")?.contains(note)).toBe(false);
    await wait(1000);
    expect(currentUrl()).toBe("/?artist=radiohed");
    expect(api.getArtistSetlists).not.toHaveBeenCalled();
  });

  it("AC-23: setlist.fm candidates show no close-matches line", async () => {
    open({ searchArtists: async () => arcticMonkeysCandidates() }, "/?artist=arctic%20monkeys");
    await screen.findByRole("heading", { level: 1, name: "Pick the Artist" });
    getByLine('3 Artists found for "arctic monkeys"');
    expect(queryByLine(MUSICBRAINZ_NOTE)).toBeNull();
  });
});

// ---------------------------------------------------------------- unknown-Artist page

/** The page's words in order: each later text appears after the earlier one in the main content. */
function expectInOrder(texts: string[]): void {
  const main = normalise(screen.getByRole("main").textContent);
  let from = 0;
  for (const text of texts) {
    const at = main.indexOf(text, from);
    expect(at, `"${text}" after position ${from} in: ${main}`).toBeGreaterThanOrEqual(0);
    from = at + text.length;
  }
}

function expectNoListEnding(): void {
  expect(screen.queryByRole("button", { name: "Load more Setlists" })).toBeNull();
  expect(queryByLine("That's every Setlist on setlist.fm.")).toBeNull();
  expect(screen.queryByRole("heading", { name: "No Setlists with songs yet" })).toBeNull();
}

describe("Setlist list for an Artist setlist.fm doesn't know", () => {
  it("AC-24: after a MusicBrainz pick it is headed with the name and says setlist.fm may not know the Artist", async () => {
    const { user } = open({
      suggestArtists: byName({ "nordlys trio": nordlysTrioSuggestions }),
      getArtistSetlists: async () => nordlysTrioPage(),
    });
    await user.type(combobox(), "nordlys trio");
    await wait(300);
    await waitFor(() => expectOptions([["Nordlys Trio", "Norwegian jazz trio"]]));
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(currentUrl()).toBe(`/artists/${NORDLYS_TRIO_MBID}`));

    await screen.findByRole("heading", { level: 2, name: UNKNOWN_ARTIST_HEADING });
    const h1 = () => screen.getByRole("heading", { level: 1, name: "Nordlys Trio" });
    expect(screen.getAllByRole("heading", { level: 1 })).toEqual([h1()]);
    expect(isBefore(h1(), screen.getByRole("heading", { level: 2, name: UNKNOWN_ARTIST_HEADING }))).toBe(true);
    expectInOrder([UNKNOWN_ARTIST_HEADING, UNKNOWN_ARTIST_LINE, MUSICBRAINZ_SENTENCE, "Search for another Artist"]);
    const again = screen.getByRole("link", { name: "Search for another Artist" });
    expect(again.getAttribute("href")).toBe("/");
    expect(isBefore(screen.getByRole("heading", { level: 2, name: UNKNOWN_ARTIST_HEADING }), again)).toBe(true);
    expectNoListEnding();
    await waitFor(() => expect(document.title).toBe("Nordlys Trio – Setlists – Playset"));
    await expectFocusOn(h1);
  });

  it("AC-24: after a setlist.fm candidate's pick it is headed with the name, without the MusicBrainz sentence", async () => {
    const { user } = open(
      { searchArtists: async () => pearlJamCandidates(), getArtistSetlists: async () => unknownArtistPage() },
      "/?artist=pearl%20jam",
    );
    await user.click(await screen.findByRole("link", { name: "Pearl Jam" }));
    await screen.findByRole("heading", { level: 2, name: UNKNOWN_ARTIST_HEADING });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Pearl Jam");
    expectInOrder([UNKNOWN_ARTIST_HEADING, UNKNOWN_ARTIST_LINE, "Search for another Artist"]);
    expect(queryByLine(MUSICBRAINZ_SENTENCE)).toBeNull();
    expect(normalise(document.body.textContent)).not.toContain("MusicBrainz");
    expectNoListEnding();
    await waitFor(() => expect(document.title).toBe("Pearl Jam – Setlists – Playset"));
  });

  it("AC-24: opened directly it is headed Artist, titled Setlists – Playset, and focuses the h1", async () => {
    open({ getArtistSetlists: async () => unknownArtistPage() }, `/artists/${PEARL_JAM_MBID}`);
    await screen.findByRole("heading", { level: 2, name: UNKNOWN_ARTIST_HEADING });
    const h1 = () => screen.getByRole("heading", { level: 1, name: "Artist" });
    expect(screen.getAllByRole("heading", { level: 1 })).toEqual([h1()]);
    expectInOrder([UNKNOWN_ARTIST_HEADING, UNKNOWN_ARTIST_LINE, "Search for another Artist"]);
    expect(screen.getByRole("link", { name: "Search for another Artist" }).getAttribute("href")).toBe("/");
    expect(queryByLine(MUSICBRAINZ_SENTENCE)).toBeNull();
    expectNoListEnding();
    await waitFor(() => expect(document.title).toBe("Setlists – Playset"));
    await expectFocusOn(h1);
  });

  it("AC-25: an empty page 1 that carries the Artist's name still says No Setlists with songs yet", async () => {
    open({ getArtistSetlists: async () => namedEmptyPage() }, `/artists/${PEARL_JAM_MBID}`);
    await screen.findByRole("heading", { level: 2, name: "No Setlists with songs yet" });
    getByLine("setlist.fm has no Setlist with songs for this Artist.");
    expect(screen.queryByRole("heading", { name: UNKNOWN_ARTIST_HEADING })).toBeNull();
    expect(queryByLine(UNKNOWN_ARTIST_LINE)).toBeNull();
  });

  it("AC-25: an empty page 1 with more pages offers Load more, and an empty last page says No Setlists with songs yet", async () => {
    let calls = 0;
    const { user } = open(
      {
        getArtistSetlists: async () => {
          calls += 1;
          return calls === 1 ? emptyPage(true) : emptyPage(false);
        },
      },
      `/artists/${PEARL_JAM_MBID}`,
    );
    await findByLine("No Setlists with songs among the newest ones. Load more to look further back.");
    await user.click(screen.getByRole("button", { name: "Load more Setlists" }));
    const heading = () => screen.getByRole("heading", { level: 2, name: "No Setlists with songs yet" });
    await waitFor(() => heading());
    expect(screen.queryByRole("heading", { name: UNKNOWN_ARTIST_HEADING })).toBeNull();
    await expectFocusOn(heading);
  });
});
