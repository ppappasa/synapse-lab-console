import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Package, Search, UsersRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type {
  AdminApiClient,
  ContentSkillSort,
  SkillListResponse,
} from "../lib/api-client";
import { ApiClientError } from "../lib/api-client";
import { describeFailure, type Failure } from "../lib/admin-errors";
import { formatDate } from "../lib/datetime";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { isImeComposing } from "../lib/ime";
import { BusyButton } from "./BusyButton";
import { ContentReader } from "./ContentReader";
import { FilterMenu } from "./FilterMenu";

type SkillSummary = SkillListResponse["items"][number];

/** The store as it was left, to come back to from another screen. */
export interface ContentBrowserView {
  search: string;
  q: string;
  sort: ContentSkillSort;
}

export interface ContentBrowserProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  /** The skill being read, if any; the store stays behind it as it was. */
  readingId: string | null;
  onRead: (skillId: string | null) => void;
  /** Given when the skill was opened from its detail on the manage side: its way back leads there. */
  onBackToManage?: () => void;
  restore?: ContentBrowserView;
  onView?: (view: ContentBrowserView) => void;
  onError: (failure: Failure) => void;
}

/** 콘텐츠 > 스킬, the read side: the skills this account may use, to find and read (ADR-0061, ADR-0065). */
export function ContentBrowser({
  api,
  lang = "ko",
  readingId,
  onRead,
  onBackToManage,
  restore,
  onView,
  onError,
}: ContentBrowserProps) {
  const t = getMessages(lang);
  const [search, setSearch] = useState(restore?.search ?? "");
  const [q, setQ] = useState(restore?.q ?? "");
  const [sort, setSort] = useState<ContentSkillSort>(restore?.sort ?? "recent");
  const [items, setItems] = useState<SkillSummary[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Why there is no list: skill access is off, or the request failed (announced above). */
  const [blocked, setBlocked] = useState<"denied" | "failed" | null>(null);
  const seq = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollTop = useRef(0);
  const reading = readingId !== null;

  useEffect(() => {
    onView?.({ search, q, sort });
  }, [onView, search, q, sort]);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setItems(null);
    setNextCursor(null);
    setLoadingMore(false);
    setBlocked(null);
    try {
      const res = await api.listContentSkills({ q, sort });
      if (mine !== seq.current) return;
      setItems(res.items);
      setNextCursor(res.nextCursor ?? null);
    } catch (e) {
      if (mine !== seq.current) return;
      setItems([]);
      if (e instanceof ApiClientError && e.body.code === "skill_access_denied") {
        setBlocked("denied");
        return;
      }
      setBlocked("failed");
      onError(describeFailure(e, t.browse.loadFailed, lang));
    }
  }, [api, q, sort, lang, onError, t]);

  useEffect(() => {
    void load();
    return () => {
      // A failure that comes after leaving belongs to no screen.
      seq.current += 1;
    };
  }, [load]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    const mine = seq.current;
    setLoadingMore(true);
    try {
      const res = await api.listContentSkills({ q, sort, cursor: nextCursor });
      if (mine !== seq.current) return;
      setItems((shown) => {
        const known = new Set(shown?.map((s) => s.id));
        return [...(shown ?? []), ...res.items.filter((s) => !known.has(s.id))];
      });
      setNextCursor(res.nextCursor ?? null);
    } catch (e) {
      if (mine === seq.current) onError(describeFailure(e, t.browse.loadFailed, lang));
    } finally {
      if (mine === seq.current) setLoadingMore(false);
    }
  }

  // `/` jumps to the search, unless something is being typed.
  useEffect(() => {
    if (reading) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const at = e.target as HTMLElement | null;
      if (at?.closest?.("input, textarea, [contenteditable], [role='dialog']")) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [reading]);

  // Coming back from a skill lands where the list was left, on the card that was opened.
  const opened = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (reading) {
      opened.current = readingId;
      return;
    }
    if (scrollRef.current) scrollRef.current.scrollTop = scrollTop.current;
    if (opened.current) {
      const cards = scrollRef.current?.querySelectorAll<HTMLElement>("[data-skill]") ?? [];
      [...cards]
        .find((el) => el.dataset.skill === opened.current)
        ?.focus({ preventScroll: true });
      opened.current = null;
    }
  }, [reading, readingId]);

  function clear() {
    setSearch("");
    setQ("");
    searchRef.current?.focus();
  }

  return (
    <>
      {readingId !== null && (
        <ContentReader
          key={readingId}
          api={api}
          lang={lang}
          skillId={readingId}
          onBack={onBackToManage ?? (() => onRead(null))}
          backLabel={onBackToManage && t.browse.backToManage}
          onError={onError}
        />
      )}
      <div
        ref={scrollRef}
        hidden={reading}
        onScroll={(e) => {
          if (!reading) scrollTop.current = e.currentTarget.scrollTop;
        }}
        className="min-h-0 flex-1 overflow-auto"
      >
        <div className="mx-auto max-w-[1160px] px-10 pb-16 pt-11">
          <h1 className="text-[30px] font-bold leading-[1.2] tracking-[-0.02em] text-[var(--text-primary)]">
            {t.browse.title}
          </h1>
          <p className="mt-2 text-[15px] text-[var(--text-secondary)]">{t.browse.subtitle}</p>

          {blocked === "denied" ? (
            <EmptyNote title={t.browse.deniedTitle} body={t.browse.deniedBody} />
          ) : (
            <>
              <label className="mt-6 flex h-[52px] items-center gap-3 rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface-sheet)] px-4 focus-within:border-[var(--text-primary)] focus-within:ring-1 focus-within:ring-[var(--text-primary)]">
                <Search
                  className="h-5 w-5 shrink-0 text-[var(--text-muted)]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
                <input
                  ref={searchRef}
                  type="search"
                  value={search}
                  aria-label={t.browse.searchLabel}
                  placeholder={t.browse.searchLabel}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    // Emptying the box brings the whole list back without another key.
                    if (e.target.value === "") setQ("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !isImeComposing(e)) setQ(search.trim());
                  }}
                  className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
                <kbd
                  aria-hidden="true"
                  className="rounded-[var(--radius-sm)] border border-[var(--border-default)] px-2 font-sans text-[12px] text-[var(--text-muted)]"
                >
                  /
                </kbd>
              </label>

              <div className="mb-4 mt-6 flex items-center justify-between gap-4">
                {q ? (
                  <h2 className="min-w-0 truncate text-[18px] font-bold tracking-[-0.01em] text-[var(--text-primary)]">
                    {t.browse.resultsFor(q)}
                  </h2>
                ) : (
                  <span />
                )}
                <FilterMenu
                  label={t.browse.sortLabel}
                  menuLabel={t.browse.sortLabel}
                  value={sort}
                  onChange={setSort}
                  align="right"
                  emphasizeChange={false}
                  options={[
                    { value: "recent", label: t.browse.sortRecent },
                    { value: "popular", label: t.browse.sortPopular },
                    { value: "name", label: t.browse.sortName },
                  ]}
                />
              </div>

              {items === null ? (
                <div role="status" aria-label={t.browse.loading} className="content-grid">
                  {Array.from({ length: 6 }, (_, i) => (
                    <div key={i} className="h-[196px] rounded-[14px] bg-[var(--surface-subtle)]" />
                  ))}
                </div>
              ) : items.length > 0 ? (
                <>
                  <ul className="content-grid">
                    {items.map((skill) => (
                      <li key={skill.id} className="flex">
                        <SkillCard skill={skill} lang={lang} onOpen={() => onRead(skill.id)} />
                      </li>
                    ))}
                  </ul>
                  {nextCursor && (
                    <div className="mt-8 flex justify-center">
                      <BusyButton
                        busy={loadingMore}
                        busyText={t.common.processing}
                        disabled={loadingMore}
                        onClick={() => void loadMore()}
                        className="btn-outline rounded-[var(--radius-md)] px-5 py-2 text-[13px] font-medium"
                      >
                        {t.browse.more}
                      </BusyButton>
                    </div>
                  )}
                </>
              ) : blocked === "failed" ? (
                <EmptyNote
                  title={t.browse.failedTitle}
                  body={t.browse.failedBody}
                  action={{ label: t.browse.retry, run: () => void load() }}
                />
              ) : q ? (
                <EmptyNote
                  title={t.browse.noMatchTitle}
                  body={t.browse.noMatchBody}
                  action={{ label: t.browse.clear, run: clear }}
                />
              ) : (
                <EmptyNote title={t.browse.emptyTitle} body={t.browse.emptyBody} />
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

function SkillCard({
  skill,
  lang,
  onOpen,
}: {
  skill: SkillSummary;
  lang: ConsoleLanguage;
  onOpen: () => void;
}) {
  const t = getMessages(lang);
  const groups = skill.visibility === "groups" ? (skill.allowedGroups ?? []) : [];
  return (
    <button
      type="button"
      data-skill={skill.id}
      onClick={onOpen}
      className="flex min-h-[196px] w-full flex-col rounded-[14px] border border-[var(--border-default)] bg-[var(--surface-sheet)] p-5 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--text-primary)]"
    >
      <span className="flex w-full items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[11px] bg-[var(--nav-selected)] text-[var(--text-primary)]">
          <Package className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block text-[16px] font-semibold leading-[1.3] text-[var(--text-primary)] [overflow-wrap:anywhere]">
            {skill.name}
          </span>
          <span className="block truncate text-[12.5px] text-[var(--text-muted)]">
            {skill.owner.name || skill.owner.loginId}
          </span>
        </span>
      </span>
      <span className="mb-4 mt-3.5 line-clamp-3 text-[14px] leading-[1.6] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
        {skill.description || t.browse.noDescription}
      </span>
      <span className="mt-auto flex w-full items-center gap-3 text-[12.5px] tabular-nums text-[var(--text-muted)]">
        {skill.latestVersionNumber != null && (
          <span>{t.browse.version(skill.latestVersionNumber)}</span>
        )}
        <span>{t.browse.recentUsers(skill.stats.recentInstallerCount)}</span>
        <time dateTime={skill.updatedAt}>{formatDate(skill.updatedAt)}</time>
        {groups.length > 0 && (
          <Badge variant="outline" className="ml-auto min-w-0 shrink" title={groups.map((g) => g.name).join(", ")}>
            <UsersRound className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span className="truncate">
              {t.browse.sharedWith(groups[0]!.name, groups.length - 1)}
            </span>
          </Badge>
        )}
      </span>
    </button>
  );
}

export function EmptyNote({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: { label: string; run: () => void };
}) {
  return (
    <div className="py-16 text-center">
      <p className="text-[16px] font-semibold text-[var(--text-primary)]">{title}</p>
      <p className="mt-1.5 text-[14px] text-[var(--text-secondary)]">{body}</p>
      {action && (
        <button
          type="button"
          onClick={action.run}
          className="btn-outline mt-4 rounded-[var(--radius-md)] px-4 py-2 text-[13px] font-medium"
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
