import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Package, Search, UsersRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Item } from "@/components/ui/item";
import { Kbd } from "@/components/ui/kbd";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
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
          <h1 className="text-3xl font-semibold tracking-tight">
            {t.browse.title}
          </h1>
          <p className="mt-2 text-base text-muted-foreground">{t.browse.subtitle}</p>

          {blocked === "denied" ? (
            <EmptyNote title={t.browse.deniedTitle} body={t.browse.deniedBody} />
          ) : (
            <>
              {/* Finding is what this page is for, so its search keeps a size of its own. */}
              <InputGroup className="mt-6 h-[52px]">
                <InputGroupAddon className="pl-4">
                  <Search className="size-5" aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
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
                  className="h-full px-3 md:text-base"
                />
                <InputGroupAddon align="inline-end" className="pr-4">
                  <Kbd aria-hidden="true">/</Kbd>
                </InputGroupAddon>
              </InputGroup>

              <div className="mb-4 mt-6 flex items-center justify-between gap-4">
                {q ? (
                  <h2 className="min-w-0 truncate text-lg font-semibold tracking-tight">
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
                    <SkillCardSkeleton key={i} />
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
                        variant="outline"
                        onClick={() => void loadMore()}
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

/** The frame of a skill's card, shared with its placeholder so that nothing moves once it loads. */
const SKILL_CARD = "min-h-[180px] flex-col flex-nowrap items-stretch gap-3 rounded-xl bg-card p-4";

/** Holds the place of a `SkillCard` while the list loads. */
function SkillCardSkeleton() {
  return (
    <Item variant="outline" aria-hidden="true" className={SKILL_CARD}>
      <div className="flex items-center gap-3">
        <Skeleton className="size-10 shrink-0 rounded-lg" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3.5 w-1/4" />
        </div>
      </div>
      <div className="flex flex-col gap-2 pt-1">
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-4/5" />
      </div>
      <Skeleton className="mt-auto h-3 w-1/2" />
    </Item>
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
    <Item
      variant="outline"
      data-skill={skill.id}
      render={<button type="button" onClick={onOpen} />}
      className={cn(SKILL_CARD, "text-left hover:bg-muted/50")}
    >
      <span className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted">
          <Package className="size-5" aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block text-base leading-snug font-medium [overflow-wrap:anywhere]">
            {skill.name}
          </span>
          <span className="block truncate text-muted-foreground">
            {skill.owner.name || skill.owner.loginId}
          </span>
        </span>
      </span>
      <span className="line-clamp-3 leading-relaxed [overflow-wrap:anywhere]">
        {skill.description || t.browse.noDescription}
      </span>
      <span className="mt-auto flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
        {skill.latestVersionNumber != null && (
          <span className="shrink-0">{t.browse.version(skill.latestVersionNumber)}</span>
        )}
        <span className="shrink-0">{t.browse.recentUsers(skill.stats.recentInstallerCount)}</span>
        <time className="shrink-0" dateTime={skill.updatedAt}>
          {formatDate(skill.updatedAt)}
        </time>
        {groups.length > 0 && (
          <Badge
            variant="outline"
            className="ml-auto min-w-0 shrink"
            title={groups.map((g) => g.name).join(", ")}
          >
            <UsersRound aria-hidden="true" />
            <span className="truncate">
              {t.browse.sharedWith(groups[0]!.name, groups.length - 1)}
            </span>
          </Badge>
        )}
      </span>
    </Item>
  );
}

/** Says why there is nothing to show, with the way on when there is one. */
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
    <Empty className="py-16">
      <EmptyHeader>
        <EmptyTitle className="text-base">{title}</EmptyTitle>
        <EmptyDescription>{body}</EmptyDescription>
      </EmptyHeader>
      {action && (
        <EmptyContent>
          <Button variant="outline" onClick={action.run}>
            {action.label}
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}
