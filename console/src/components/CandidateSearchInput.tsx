import { useEffect, useId, useRef, useState } from "react";
import { Search, UserCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AdminApiClient, GroupCandidateDto } from "../lib/api-client";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { isImeComposing } from "../lib/ime";

const DEBOUNCE_MS = 180;

export interface CandidateSearchInputProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  /** When set, queries `/admin/api/groups/{groupId}/member-candidates` (admins & group leaders). Otherwise searches `ACTIVE` users directly (admins only). */
  groupId?: string;
  excludeMembers?: boolean;
  label: string;
  placeholder?: string;
  selected: GroupCandidateDto | null;
  unavailable?: (candidate: GroupCandidateDto) => string | null;
  onSelect: (candidate: GroupCandidateDto | null) => void;
}

type Results =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "done"; items: GroupCandidateDto[] };

/** Picks one `ACTIVE` user for group leader or member assignment. */
export function CandidateSearchInput({
  api,
  lang = "ko",
  groupId,
  excludeMembers = false,
  label,
  placeholder,
  selected,
  unavailable,
  onSelect,
}: CandidateSearchInputProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Results>({ state: "loading" });
  const [active, setActive] = useState(-1);
  const seq = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const refocus = useRef(false);
  const listId = useId();
  const t = getMessages(lang);

  const items = results.state === "done" ? results.items : [];
  const checkUnavailable = (c: GroupCandidateDto) => (unavailable ? unavailable(c) : null);
  const selectable = items.flatMap((c, index) => (checkUnavailable(c) ? [] : [index]));

  useEffect(() => {
    if (!open) return;
    const mine = ++seq.current;
    setResults({ state: "loading" });
    setActive(-1);
    const timer = window.setTimeout(() => {
      api
        .searchGroupCandidates(groupId, { q: query.trim() || undefined, excludeMembers })
        .then((res) => {
          if (mine !== seq.current) return;
          setResults({ state: "done", items: res.items });
        })
        .catch(() => {
          if (mine === seq.current) setResults({ state: "failed" });
        });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [api, excludeMembers, groupId, open, query]);

  useEffect(() => {
    if (!selected && refocus.current) {
      refocus.current = false;
      inputRef.current?.focus();
    }
  }, [selected]);

  function choose(c: GroupCandidateDto) {
    if (checkUnavailable(c)) return;
    setOpen(false);
    setQuery("");
    onSelect(c);
  }

  function move(step: 1 | -1) {
    if (selectable.length === 0) return;
    const at = selectable.indexOf(active);
    const next = at < 0 ? (step === 1 ? 0 : selectable.length - 1) : at + step;
    setActive(selectable[(next + selectable.length) % selectable.length]!);
  }

  if (selected) {
    return (
      <span className="flex min-w-0 flex-1 h-8 items-center gap-2 rounded-lg border pr-1 pl-2.5 text-sm">
        <UserCheck
          className="size-4 shrink-0 text-muted-foreground"
          strokeWidth={2.1}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate text-foreground">
          {selected.name}{" "}
          <span className="font-mono text-muted-foreground">({selected.loginId})</span>
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t.userSearch.clearAria(label)}
          onClick={() => {
            refocus.current = true;
            onSelect(null);
          }}
        >
          <X aria-hidden="true" />
        </Button>
      </span>
    );
  }

  const activeId = active >= 0 ? `${listId}-${active}` : undefined;

  return (
    <div className="relative min-w-0 flex-1">
      <Search
        className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={activeId}
        placeholder={placeholder ?? t.groups.candidateSearchPlaceholder}
        value={query}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (!open) setOpen(true);
            else move(1);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            if (open) move(-1);
          } else if (e.key === "Enter" && open && active >= 0 && items[active]) {
            e.preventDefault();
            choose(items[active]!);
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            // Only the list closes, not the dialog the input may sit in.
            e.stopPropagation();
            setOpen(false);
          }
        }}
        className="pl-8"
      />
      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label={t.userSearch.listAria(label)}
          className="absolute left-0 right-0 z-30 mt-1 max-h-56 overflow-y-auto rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10"
        >
          {results.state === "loading" && (
            <div className="px-2 py-1.5 text-sm text-muted-foreground">
              {t.groups.candidateSearching}
            </div>
          )}
          {results.state === "failed" && (
            <div className="px-2 py-1.5 text-sm text-destructive">
              {t.groups.candidateFailed}
            </div>
          )}
          {results.state === "done" && items.length === 0 && (
            <div className="px-2 py-1.5 text-sm text-muted-foreground">
              {t.groups.candidateEmpty}
            </div>
          )}
          {results.state === "done" &&
            items.map((c, index) => {
              const reason = checkUnavailable(c);
              const isHighlighted = index === active;
              return (
                <button
                  key={c.id}
                  id={`${listId}-${index}`}
                  type="button"
                  role="option"
                  aria-selected={isHighlighted}
                  aria-disabled={reason !== null}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (!reason) choose(c);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm ${
                    reason
                      ? "cursor-not-allowed text-muted-foreground opacity-60"
                      : isHighlighted
                        ? "bg-accent text-foreground"
                        : "text-foreground hover:bg-accent"
                  }`}
                >
                  <span className="min-w-0 truncate">
                    {c.name}{" "}
                    <span className="font-mono text-muted-foreground">({c.loginId})</span>
                  </span>
                  {reason && <span className="shrink-0 text-xs">{reason}</span>}
                </button>
              );
            })}
        </div>
      )}
    </div>
  );
}
