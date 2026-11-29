// Artist suggestions while a Visitor types: limited per Visitor address, answered from the suggestion
// cache when it can be, and otherwise from one core call shared by every Visitor typing the same name.
// setlist.fm and MusicBrainz are shared by every Visitor, so neither may be flooded by typing.
import { Router, type Response } from "express";
import { RunCancelledError, suggestArtists } from "../../../core/index.js";
import {
  ROUTES,
  artistSuggestionsQuerySchema,
  artistSuggestionsResponseSchema,
  type ArtistSuggestionsResponse,
} from "../../shared/index.js";
import { CATALOGUE } from "../catalogue.js";
import { createAddressWindow } from "../limits.js";
import { artistsResponseOf, checked } from "../shapes.js";
import { createSuggestionCache, suggestionCacheKeyOf } from "../suggestion-cache.js";
import { addressOf, parsed, type RouteContext } from "./context.js";

const MINUTE_MS = 60 * 1000;
/** Suggestions rarely change within an hour. */
const ANSWER_LIFETIME_MS = 60 * MINUTE_MS;
/** A busy MusicBrainz is asked again soon, so a typo isn't left without suggestions for long. */
const WITHOUT_MUSICBRAINZ_LIFETIME_MS = MINUTE_MS;

/** One core call for a cache key, and how many Visitors still wait for it. */
interface SharedCall {
  answer: Promise<ArtistSuggestionsResponse>;
  waiting: number;
  controller: AbortController;
}

export function suggestionRoutes({ config, services, now, log, refuse }: RouteContext): Router {
  const suggestionWindow = createAddressWindow(config.suggestLimit);
  const cache = createSuggestionCache();
  const running = new Map<string, SharedCall>();
  const router = Router();

  function startCall(key: string, name: string): SharedCall {
    const controller = new AbortController();
    const answer = suggestArtists(services, name, { signal: controller.signal }).then((result) => {
      // Everyone left while the answer was on its way: it is no one's, so it is neither kept nor logged.
      if (controller.signal.aborted) throw new RunCancelledError();
      const body = checked(
        artistSuggestionsResponseSchema,
        "Artist suggestions answer",
        artistsResponseOf({ candidates: result.suggestions }),
      );
      const unavailable = result.fallback === "unavailable";
      if (unavailable) log.musicBrainzUnavailable();
      cache.store(key, body, now(), unavailable ? WITHOUT_MUSICBRAINZ_LIFETIME_MS : ANSWER_LIFETIME_MS);
      return body;
    });
    const call: SharedCall = { answer, waiting: 0, controller };
    const ended = () => {
      if (running.get(key) === call) running.delete(key);
    };
    answer.then(ended, ended);
    running.set(key, call);
    return call;
  }

  /** The shared call's answer for this Visitor, or undefined once they left; the last one to leave cancels it. */
  async function waitFor(key: string, name: string, res: Response): Promise<ArtistSuggestionsResponse | undefined> {
    const call = running.get(key) ?? startCall(key, name);
    call.waiting++;
    let left = false;
    const leave = () => {
      left = true;
      call.waiting--;
      if (call.waiting > 0) return;
      if (running.get(key) === call) running.delete(key);
      call.controller.abort();
    };
    res.once("close", leave);
    try {
      const answer = await call.answer;
      return left ? undefined : answer;
    } catch (error) {
      if (left) return undefined;
      throw error;
    } finally {
      res.off("close", leave);
    }
  }

  router.get(ROUTES.artistSuggestions, async (req, res) => {
    const { name } = parsed(artistSuggestionsQuerySchema, req.query, CATALOGUE.suggestionNameInvalid);
    const address = addressOf(req);
    const askedAt = now();
    const wait = suggestionWindow.waitFor(address, askedAt);
    if (wait !== undefined) throw refuse(CATALOGUE.tooManySuggestions, wait);
    // Counted on arrival, cache hits too: the limit guards the server as well as setlist.fm and MusicBrainz.
    suggestionWindow.count(address, askedAt);

    const key = suggestionCacheKeyOf(name);
    const cached = cache.find(key, askedAt);
    if (cached !== undefined) {
      res.json(cached);
      return;
    }
    if (res.destroyed) return;
    const answer = await waitFor(key, name, res);
    if (answer !== undefined) res.json(answer);
  });

  return router;
}
