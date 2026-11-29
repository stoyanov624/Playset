import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router";
import type { SetlistSummary } from "../../shared/index.js";
import { ActionError } from "../components/ActionError.js";
import { BackLink } from "../components/BackLink.js";
import { Button } from "../components/Button.js";
import { Heading } from "../components/Heading.js";
import { LoadingLine } from "../components/LoadingLine.js";
import { ScreenError } from "../components/ScreenError.js";
import { SearchLink } from "../components/SearchLink.js";
import { useAnnounce } from "../context/announcer.js";
import { useApi } from "../context/api.js";
import { useHasNavigated } from "../context/navigation.js";
import { counted } from "../format.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import { useShownError } from "../hooks/useShownError.js";
import { readArtistName, readFoundOnMusicBrainz, type SetlistState } from "../navigation-state.js";
import { SetlistSummaryRow } from "./SetlistSummaryRow.js";
import styles from "./SetlistListScreen.module.css";

/** Setlists from every page, in order; setlist.fm pages shift when a new Setlist is added, so ids repeat. */
function uniqueSetlists(pages: { setlists: SetlistSummary[] }[]): { setlists: SetlistSummary[]; addedByLastPage: number } {
  const seen = new Set<string>();
  const setlists: SetlistSummary[] = [];
  let addedByLastPage = 0;
  pages.forEach((page, index) => {
    for (const setlist of page.setlists) {
      if (seen.has(setlist.id)) continue;
      seen.add(setlist.id);
      setlists.push(setlist);
      if (index === pages.length - 1) addedByLastPage += 1;
    }
  });
  return { setlists, addedByLastPage };
}

/** `/artists/:mbid`: an Artist's Setlists, newest first, one page at a time. */
export function SetlistListScreen({ mbid }: { mbid: string }) {
  const api = useApi();
  const announce = useAnnounce();
  const navigated = useHasNavigated();
  const { state } = useLocation();
  const pickedName = readArtistName(state);
  const foundOnMusicBrainz = readFoundOnMusicBrainz(state);

  const list = useInfiniteQuery({
    queryKey: ["setlists", mbid],
    queryFn: ({ pageParam, signal }) => api.getArtistSetlists(mbid, pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (last, _pages, lastPage) => (last.hasMore ? lastPage + 1 : undefined),
  });
  const pages = useMemo(() => list.data?.pages ?? [], [list.data]);
  const firstPageError = useShownError(list.data === undefined ? list.error : null, list.isFetching);
  const morePagesError = useShownError(list.isFetchNextPageError ? list.error : null, list.isFetchingNextPage);

  const name = pages.find((page) => page.artist.name !== undefined)?.artist.name ?? pickedName;
  useDocumentTitle(name === undefined ? "Setlists – Playset" : `${name} – Setlists – Playset`);
  const { setlists, addedByLastPage } = useMemo(() => uniqueSetlists(pages), [pages]);
  // setlist.fm answers an Artist it doesn't know (or one with no Setlists at all) with one empty,
  // nameless page; an Artist it knows always comes back with its name.
  const [firstPage] = pages;
  const unknownArtist =
    pages.length === 1 &&
    firstPage !== undefined &&
    firstPage.setlists.length === 0 &&
    firstPage.artist.name === undefined &&
    !firstPage.hasMore;

  // Only pages loaded while the Visitor is here are announced, not those kept from an earlier visit.
  const pageCount = pages.length;
  const announcedPages = useRef(pageCount);
  const firstNewRow = useRef<HTMLAnchorElement>(null);
  const endLine = useRef<HTMLParagraphElement>(null);
  const emptyHeading = useRef<HTMLHeadingElement>(null);
  const hasNextPage = list.hasNextPage;
  const listIsEmpty = setlists.length === 0;
  useEffect(() => {
    if (pageCount > announcedPages.current && pageCount > 1) {
      announce(addedByLastPage === 0 ? "No more Setlists" : `${counted(addedByLastPage, "more Setlist", "more Setlists")} loaded`);
      // The last page takes Load more away; focus goes on to what it added, to the end line, or,
      // when no Setlist with songs was found at all, to the empty state.
      if (!hasNextPage) {
        const target = addedByLastPage > 0 ? firstNewRow : listIsEmpty ? emptyHeading : endLine;
        target.current?.focus();
      }
    }
    announcedPages.current = pageCount;
  }, [pageCount, addedByLastPage, hasNextPage, listIsEmpty, announce]);
  // Only a row brought by Load more is "new"; the first page is reached through the heading.
  const firstNewIndex = pageCount > 1 && addedByLastPage > 0 ? setlists.length - addedByLastPage : -1;

  function loadMore() {
    if (!list.isFetchingNextPage) void list.fetchNextPage();
  }

  const fromList: SetlistState = { fromList: { mbid, artistName: name } };

  function morePart() {
    if (morePagesError !== null) {
      return (
        <ActionError key={morePagesError.key} error={morePagesError.error} retrying={morePagesError.retrying} onRetry={loadMore} />
      );
    }
    if (list.hasNextPage) {
      return (
        <div className={styles.more}>
          <Button variant="secondary" wide busy={list.isFetchingNextPage} onActivate={loadMore}>
            {list.isFetchingNextPage ? "Loading…" : "Load more Setlists"}
          </Button>
        </div>
      );
    }
    if (listIsEmpty) return null;
    return (
      <p ref={endLine} tabIndex={-1} className={styles.end}>
        That's every Setlist on setlist.fm.
      </p>
    );
  }

  function listPart() {
    if (firstPageError !== null) {
      return (
        <ScreenError
          key={firstPageError.key}
          error={firstPageError.error}
          headingLevel={2}
          retrying={firstPageError.retrying}
          onRetry={() => void list.refetch()}
        />
      );
    }
    if (list.data === undefined) return <LoadingLine text="Loading Setlists…" />;
    if (unknownArtist) {
      return (
        <section>
          <h2 className={styles.emptyHeading}>No Setlists on setlist.fm</h2>
          <p className={styles.text}>setlist.fm has no Setlists for this Artist yet.</p>
          {foundOnMusicBrainz ? (
            <p className={styles.text}>This Artist was found on MusicBrainz, so setlist.fm may not know it.</p>
          ) : null}
          <SearchLink>Search for another Artist</SearchLink>
        </section>
      );
    }
    return (
      <>
        {listIsEmpty && !hasNextPage ? (
          <section>
            <h2 ref={emptyHeading} tabIndex={-1} className={styles.emptyHeading}>
              No Setlists with songs yet
            </h2>
            <p className={styles.text}>setlist.fm has no Setlist with songs for this Artist.</p>
            <SearchLink>Search for another Artist</SearchLink>
          </section>
        ) : null}
        {listIsEmpty && hasNextPage ? (
          <p className={styles.text}>No Setlists with songs among the newest ones. Load more to look further back.</p>
        ) : null}
        {listIsEmpty ? null : (
          <ol className={styles.rows}>
            {setlists.map((setlist, index) => (
              <SetlistSummaryRow
                key={setlist.id}
                setlist={setlist}
                state={fromList}
                linkRef={index === firstNewIndex ? firstNewRow : undefined}
              />
            ))}
          </ol>
        )}
        {morePart()}
      </>
    );
  }

  return (
    <div className={styles.flow}>
      <BackLink to="/" label="New search" />
      {/* A picked Artist's list is a new step even while page 1 loads, so focus moves at once. */}
      <Heading level={1} className={styles.heading} focusWhen={navigated || list.data !== undefined}>
        {name ?? (unknownArtist ? "Artist" : "Setlists")}
      </Heading>
      {unknownArtist ? null : <p className={styles.subtitle}>Setlists on setlist.fm, newest first</p>}
      {listPart()}
    </div>
  );
}
