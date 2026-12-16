"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { TableViewApi } from "@/hooks/use-table-view";
import { pageRange, type ServerTableQuery } from "@/lib/table/server-query";
import { errorMessage } from '@/lib/errors/message';

/**
 * One page of rows from the server, instead of the whole table in the browser.
 *
 * Every list screen used to `.select('*')` with no limit and then search,
 * filter and paginate in JavaScript. That is fine at 200 rows and fatal at
 * 200,000 — see docs/engineering/WEB_PERFORMANCE_RESEARCH_2026-10-12.md.
 *
 * The hook owns the paging and search state; the screen owns the query. It
 * deliberately does NOT cache: these are per-user, per-account, RLS-filtered
 * rows that change constantly, and a stale list of orders is worse than a
 * round-trip.
 */
export function useServerTable<T>({
  tableView,
  buildQuery,
  enabled = true,
  deps = [],
  searchDebounceMs = 300,
}: {
  tableView: TableViewApi;
  buildQuery: ServerTableQuery<T>;
  /** Hold off querying until the screen knows its account. */
  enabled?: boolean;
  /** Extra values that should re-run the query when they change. */
  deps?: unknown[];
  searchDebounceMs?: number;
}) {
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [page, setPageRaw] = useState(1);

  const [search, setSearchRaw] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const { pageSize, setPageSize, filterState } = tableView;

  /**
   * Only the newest request may write state. Without this, typing fast lets an
   * earlier, slower response land last, and the screen shows results for a
   * search the user has already moved on from.
   */
  const requestId = useRef(0);

  /**
   * Hold the latest `buildQuery` without making it a dependency: screens define
   * it inline, so it is a new function identity on every render and would
   * re-fetch forever.
   */
  const queryRef = useRef(buildQuery);
  queryRef.current = buildQuery;

  const setSearch = useCallback((next: string) => setSearchRaw(next), []);
  const setPage = useCallback((next: number) => setPageRaw(Math.max(1, next)), []);

  /**
   * Debounce the text, and send every change back to page 1 — results for a new
   * search have nothing to do with the page number of the old one.
   *
   * `skipFirst` keeps the initial mount from counting as a change, which would
   * otherwise fire a second query before the first had returned.
   */
  const firstSearchRun = useRef(true);
  useEffect(() => {
    if (firstSearchRun.current) {
      firstSearchRun.current = false;
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPageRaw(1);
    }, searchDebounceMs);
    return () => clearTimeout(timer);
  }, [search, searchDebounceMs]);

  // A filter change is the same story: back to page 1.
  const filterKey = useMemo(() => JSON.stringify(filterState ?? {}), [filterState]);
  const firstFilterRun = useRef(true);
  useEffect(() => {
    if (firstFilterRun.current) {
      firstFilterRun.current = false;
      return;
    }
    setPageRaw(1);
  }, [filterKey]);

  const [reloadToken, setReloadToken] = useState(0);
  /** Re-run the current query — call after a save or delete on this screen. */
  const reload = useCallback(() => setReloadToken((n) => n + 1), []);

  /**
   * COUNT ONLY WHEN THE ANSWER CAN HAVE CHANGED.
   *
   * Founder, 2026-12-15: "Customer visit table takes lot of load... any module
   * [with] a lot of data takes too much load."
   *
   * An exact count makes PostgREST walk every row that matches the filter, in
   * the same statement that fetches the twenty on screen. So the request's cost
   * tracked the size of the whole table rather than the size of the page, and
   * it was paid again on every page turn — even though paging from 1 to 2
   * cannot change how many rows match.
   *
   * The count is therefore requested on the first query of a given search +
   * filter + scope, and the answer is kept for every page after it. Anything
   * that CAN change the total — a new search, a filter, a changed scope, an
   * explicit reload after a save or delete — counts again.
   *
   * The screen itself is unaffected: `total` keeps the same value either way,
   * so the pager and "showing x of y" read exactly as before. This is the other
   * half of the fix; the first half is the (account_id, sort DESC) indexes in
   * migration 20261215150000, without which the database sorted the entire
   * account to hand back twenty rows.
   */
  const countedKey = useRef<string | null>(null);
  const countKey = JSON.stringify([debouncedSearch, filterKey, reloadToken, deps]);
  const needsCount = countedKey.current !== countKey;

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    const id = ++requestId.current;
    let cancelled = false;
    setLoading(true);

    const run = async () => {
      const supabase = createClient();
      const { from, to } = pageRange(page, pageSize);
      try {
        const res = await queryRef.current(supabase, {
          search: debouncedSearch,
          filters: filterState ?? {},
          from,
          to,
          count: needsCount ? "exact" : undefined,
        });
        if (cancelled || id !== requestId.current) return;
        if (res.error) {
          setError(res.error.message);
          setRows([]);
          setTotal(0);
          // A failed query proves nothing about the total, so the next one
          // must ask again rather than trusting a count from before it.
          countedKey.current = null;
        } else {
          setError(null);
          setRows(res.data ?? []);
          if (needsCount) {
            setTotal(res.count ?? 0);
            countedKey.current = countKey;
          }
          // else: same filter, different page — the previous total still holds.
        }
      } catch (err) {
        if (cancelled || id !== requestId.current) return;
        setError(errorMessage(err, String(err)));
        setRows([]);
        setTotal(0);
      } finally {
        if (!cancelled && id === requestId.current) setLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
    // filterState is covered by filterKey; buildQuery is held in a ref on purpose.
    // `needsCount` is derived from the dependencies already listed; adding it
    // would re-run the effect the moment the count lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, page, pageSize, debouncedSearch, filterKey, reloadToken, ...deps]);

  /**
   * Deleting the last row of the last page must not strand the user on an empty
   * page with no way back.
   */
  useEffect(() => {
    const lastPage = Math.max(1, Math.ceil(total / pageSize));
    if (page > lastPage) setPageRaw(lastPage);
  }, [total, pageSize, page]);

  const serverPagination = useMemo(
    () => ({
      total,
      page,
      pageSize,
      onPageChange: setPage,
      onPageSizeChange: (n: number) => {
        setPageSize(n);
        setPageRaw(1);
      },
    }),
    [total, page, pageSize, setPage, setPageSize],
  );

  return {
    rows,
    total,
    loading,
    error,
    search,
    setSearch,
    page,
    setPage,
    reload,
    serverPagination,
  };
}
