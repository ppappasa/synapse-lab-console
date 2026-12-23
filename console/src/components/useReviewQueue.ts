import { useCallback, useEffect, useRef, useState } from "react";
import { useCursorPager } from "./Pager";

export interface QueueEntry {
  /** Unique in the queue, across every kind of request. */
  key: string;
}

export interface QueuePage<R> {
  items: R[];
  nextCursor?: string | null;
  total: number;
}

interface ReviewQueueOptions<R> {
  /** Must keep its identity between renders: a new one, from new filters, loads the first page. */
  fetchPage: (cursor: string | undefined) => Promise<QueuePage<R>>;
  /** `decided` is true when the load followed a decision the server had already confirmed. */
  onLoadFailed: (error: unknown, decided: boolean) => void;
  /** The polled pending count; when it moves, the page reloads without announcing anything. */
  pendingCount: number | null;
  /** A request to open as soon as the first page shows it. */
  initialKey?: string | null;
}

/**
 * The request to open after `key` was decided: the one that followed it, or the one before it when
 * it was the last. `before` is the list it was decided in and `after` the reloaded one, which can
 * have gained requests from the next page or, when its page emptied, be the page before.
 */
export function requestAfter<R extends QueueEntry>(
  key: string,
  before: readonly R[],
  after: readonly R[],
  steppedBack = false
): R | null {
  const rest = after.filter((row) => row.key !== key);
  const at = before.findIndex((row) => row.key === key);
  for (const row of before.slice(at + 1)) {
    const listed = rest.find((r) => r.key === row.key);
    if (listed) return listed;
  }
  if (steppedBack) return rest.at(-1) ?? null;
  for (const row of before.slice(0, Math.max(at, 0)).reverse()) {
    const index = rest.findIndex((r) => r.key === row.key);
    if (index >= 0) return rest[index + 1] ?? rest[index]!;
  }
  return rest[0] ?? null;
}

/**
 * A page of waiting requests with the one under review and the ticked ones (ADR-0061, decision 3).
 * Shared by both approval screens: `settle` opens the next request once a decision is confirmed.
 */
export function useReviewQueue<R extends QueueEntry>({
  fetchPage,
  onLoadFailed,
  pendingCount,
  initialKey = null,
}: ReviewQueueOptions<R>) {
  const pager = useCursorPager();
  /** `null` until the first answer. */
  const [rows, setRows] = useState<R[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<R | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  /** A decision was confirmed and the next request is on its way. */
  const [advancing, setAdvancing] = useState(false);
  /** When the last request opened by itself; `0` before any did. */
  const [advancedAt, setAdvancedAt] = useState(0);

  // Decisions answer late, after polls and other choices: they read what is on screen by then.
  const now = useRef({ rows, selected, page: pager.page, onLoadFailed });
  now.current = { rows, selected, page: pager.page, onLoadFailed };
  const seq = useRef(0);
  const wanted = useRef(initialKey);
  /** The decision whose reload has not come back. Whichever load finishes first completes it. */
  const settled = useRef<{ key: string; before: R[]; page: number; advance: boolean } | null>(null);

  const { cursorUpTo, loaded } = pager;
  const load = useCallback(
    async function loadPage(index = 0, background = false): Promise<void> {
      const mine = ++seq.current;
      try {
        const res = await fetchPage(await cursorUpTo(index, fetchPage));
        if (mine !== seq.current) return;
        // A page emptied by decisions steps back to the one before.
        if (!loaded(index, res)) return await loadPage(index - 1, background);
        const listed = new Set(res.items.map((row) => row.key));
        const done = settled.current;
        settled.current = null;
        setRows(res.items);
        setFailed(false);
        setAdvancing(false);
        setChecked((prev) => new Set([...prev].filter((key) => listed.has(key))));
        if (done?.advance) {
          setSelected(requestAfter(done.key, done.before, res.items, index < done.page));
          setAdvancedAt(Date.now());
          return;
        }
        const reopen = wanted.current;
        wanted.current = null;
        // The open request stays as it was read, so a decision on an older version is refused.
        setSelected((prev) =>
          prev
            ? listed.has(prev.key)
              ? prev
              : null
            : (res.items.find((row) => row.key === reopen) ?? null)
        );
      } catch (e) {
        if (mine !== seq.current) return;
        const decided = settled.current !== null;
        settled.current = null;
        setAdvancing(false);
        if (background && !decided) return;
        setFailed(true);
        now.current.onLoadFailed(e, decided);
      }
    },
    [fetchPage, cursorUpTo, loaded]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const lastCount = useRef(pendingCount);
  useEffect(() => {
    const previous = lastCount.current;
    lastCount.current = pendingCount;
    if (previous === null || pendingCount === null || previous === pendingCount) return;
    void load(now.current.page, true);
  }, [pendingCount, load]);

  function select(row: R | null) {
    // Choosing by hand while a decision is on its way wins over opening the next one.
    if (settled.current) settled.current.advance = false;
    wanted.current = null;
    setAdvancing(false);
    setSelected(row);
  }

  /** The server confirmed a decision on `key`: reloads, and opens the next if it was open. */
  async function settle(key: string) {
    const { rows, selected, page } = now.current;
    const open = selected?.key === key;
    // A late answer for a request left behind must not cancel the step to the next one.
    if (open || !settled.current) {
      settled.current = { key, before: rows ?? [], page, advance: open };
    }
    if (open) {
      setSelected(null);
      setAdvancing(true);
    }
    await load(page);
  }

  /** `key` turned out to be decided or changed elsewhere: closes it and reloads, without moving on. */
  async function drop(key: string) {
    if (now.current.selected?.key === key) setSelected(null);
    await load(now.current.page);
  }

  /** Reloads the page on screen; `decided` when the server had just confirmed decisions on it. */
  async function reload(decided = false) {
    const { rows, page } = now.current;
    if (decided) settled.current ??= { key: "", before: rows ?? [], page, advance: false };
    await load(page);
  }

  function toggle(key: string, on: boolean) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  /** Starts over with nothing ticked and no request open. */
  function clear() {
    select(null);
    setChecked(new Set());
  }

  return {
    pager,
    rows,
    failed,
    selected,
    select,
    advancing,
    advancedAt,
    checked,
    toggle,
    clearChecked: () => setChecked(new Set()),
    clear,
    load,
    reload,
    settle,
    drop,
  };
}

export type ReviewQueue<R extends QueueEntry> = ReturnType<typeof useReviewQueue<R>>;
