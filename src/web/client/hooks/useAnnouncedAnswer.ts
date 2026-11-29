// Tells screen reader users what the suggestions popup shows, once per settled text.
import { useEffect, useRef } from "react";
import type { ArtistSuggestionsResponse } from "../../shared/index.js";
import { isMusicBrainzAnswer } from "../artist-source.js";
import { useAnnounce } from "../context/announcer.js";
import { counted } from "../format.js";

function announcement(answer: ArtistSuggestionsResponse): string {
  const count = answer.artists.length;
  if (count === 0) return "No suggestions";
  if (isMusicBrainzAnswer(answer.artists)) {
    return `Nothing on setlist.fm by that name. ${counted(count, "close match", "close matches")}`;
  }
  return counted(count, "suggestion", "suggestions");
}

/** Announces `answer` the first time it shows for the settled text with id `settledId`. */
export function useAnnouncedAnswer(answer: ArtistSuggestionsResponse | undefined, settledId: number | undefined, shown: boolean): void {
  const announce = useAnnounce();
  const announcedId = useRef(-1);
  useEffect(() => {
    if (answer !== undefined && settledId !== undefined && shown && announcedId.current !== settledId) {
      announcedId.current = settledId;
      announce(announcement(answer));
    }
  }, [answer, settledId, shown, announce]);
}
