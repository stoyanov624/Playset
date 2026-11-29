// The server's Artist suggestions for a settled text: kept for the visit, cancelled when the text
// moves on, and held back while a rate limit's wait runs.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { ArtistSuggestionsResponse } from "../../shared/index.js";
import { ApiCallError } from "../api/index.js";
import { useApi } from "../context/api.js";

function suggestionsKey(text: string) {
  return ["artist-suggestions", text] as const;
}

interface SuggestionsAnswer {
  answer: ArtistSuggestionsResponse | undefined;
  /** The text's request failed and is not being asked again. */
  failed: boolean;
  /** A request for the text is on its way. */
  fetching: boolean;
  /** Whether asking for `text` now is worth it. */
  mayAsk: (text: string) => boolean;
}

/** `text` is the settled text, or null when nothing is being asked. */
export function useSuggestionsAnswer(text: string | null): SuggestionsAnswer {
  const api = useApi();
  const queryClient = useQueryClient();
  const blockedUntil = useRef(0);
  const handledErrorAt = useRef(0);

  // Leaving the text (a new key, or no key) aborts its request, since the signal is passed on.
  const query = useQuery({
    queryKey: suggestionsKey(text ?? ""),
    queryFn: ({ queryKey: [, name], signal }) => api.suggestArtists(name, signal),
    enabled: text !== null,
  });
  const asking = text !== null;

  // Only a failure that just happened starts a wait, not one kept in the cache from earlier.
  const error = asking ? query.error : null;
  const errorAt = query.errorUpdatedAt;
  useEffect(() => {
    if (error === null || errorAt <= handledErrorAt.current) return;
    handledErrorAt.current = errorAt;
    if (error instanceof ApiCallError && error.code === "RATE_LIMITED" && error.retryAfterSeconds !== undefined) {
      blockedUntil.current = Date.now() + error.retryAfterSeconds * 1000;
    }
  }, [error, errorAt]);

  // Asking again before a rate limit's wait is over would only be refused again. A text answered
  // earlier in the visit still shows its answer: that needs no request.
  function mayAsk(next: string): boolean {
    const answered = queryClient.getQueryData<ArtistSuggestionsResponse>(suggestionsKey(next)) !== undefined;
    return answered || Date.now() >= blockedUntil.current;
  }

  return {
    answer: asking ? query.data : undefined,
    // A failed text asked again counts as on its way while it is retried.
    failed: asking && query.isError && !query.isFetching,
    fetching: asking && query.isFetching,
    mayAsk,
  };
}
