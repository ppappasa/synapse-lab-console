import { useEffect, useId, useRef, useState } from "react";
import { Search, UserCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AdminApiClient, AdminUserListItemDto } from "../lib/api-client";
import { getMessages, roleLabel, type ConsoleLanguage } from "../lib/i18n";
import { isImeComposing } from "../lib/ime";

/** Rows offered at once; typing more narrows the list. */
const SHOWN = 8;
const DEBOUNCE_MS = 200;

export interface UserSearchInputProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  label: string;
  selected: AdminUserListItemDto | null;
  /** Why a listed user cannot be chosen, or `null` when they can. */
  unavailable: (user: AdminUserListItemDto) => string | null;
  onSelect: (user: AdminUserListItemDto | null) => void;
}

type Results =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "done"; items: AdminUserListItemDto[]; more: boolean };

/** Picks one `ACTIVE` user by name or login ID (a keyboard-operable combo box). */
export function UserSearchInput({
  api,
  lang = "ko",
  label,
  selected,
  unavailable,
  onSelect,
}: UserSearchInputProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Results>({ state: "loading" });
  const [active, setActive] = useState(-1);
  // A late response for earlier text must not replace the current list.
  const sequence = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const listId = useId();
  const t = getMessages(lang).userSearch;

  const items = results.state === "done" ? results.items : [];
  const selectable = items.flatMap((user, index) => (unavailable(user) ? [] : [index]));

  useEffect(() => {
    if (!open) return;
    const mine = ++sequence.current;
    setResults({ state: "loading" });
    setActive(-1);
    const timer = window.setTimeout(() => {
      api
        .listUsers({ status: "ACTIVE", q: query.trim() || undefined })
        .then((res) => {
          if (mine !== sequence.current) return;
          setResults({
            state: "done",
            items: res.items.slice(0, SHOWN),
            more: res.items.length > SHOWN || Boolean(res.nextCursor),
          });
        })
        .catch(() => {
          if (mine === sequence.current) setResults({ state: "failed" });
        });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [api, open, query]);

  // The list can open below the visible part of the sheet.
  useEffect(() => {
    if (open && results.state === "done") list.current?.scrollIntoView?.({ block: "nearest" });
  }, [open, results.state]);

  useEffect(() => {
    if (!selected && refocus.current) {
      refocus.current = false;
      input.current?.focus();
    }
  }, [selected]);

  function choose(user: AdminUserListItemDto) {
    if (unavailable(user)) return;
    setOpen(false);
    setQuery("");
    onSelect(user);
  }

  function move(step: 1 | -1) {
    if (selectable.length === 0) return;
    const at = selectable.indexOf(active);
    const next = at < 0 ? (step === 1 ? 0 : selectable.length - 1) : at + step;
    setActive(selectable[(next + selectable.length) % selectable.length]!);
  }

  if (selected) {
    return (
      <span className="flex min-w-[220px] flex-1 h-8 items-center gap-2 rounded-lg border pr-1 pl-2.5 text-sm">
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
          aria-label={t.clearAria(label)}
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
    <div className="relative min-w-[220px] flex-1">
      <Search
        className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        ref={input}
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={activeId}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder={t.placeholder}
        value={query}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) setOpen(true);
            else move(e.key === "ArrowDown" ? 1 : -1);
          } else if (e.key === "Enter" && open) {
            e.preventDefault();
            // Without a highlighted row, a single possible match is the one meant.
            const index = active >= 0 ? active : selectable.length === 1 ? selectable[0]! : -1;
            const user = items[index];
            if (user) choose(user);
          } else if (e.key === "Escape" && open) {
            // Only the list closes, not a dialog the input may sit in.
            e.stopPropagation();
            setOpen(false);
          }
        }}
        className="pl-8"
      />
      {open && (
        <div
          ref={list}
          // Pressing inside the list must not take focus from the input, which would close it.
          onMouseDown={(e) => e.preventDefault()}
          className="absolute left-0 right-0 top-full z-20 mt-1 max-h-72 overflow-auto rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10"
        >
          <ul id={listId} role="listbox" aria-label={t.listAria(label)}>
            {items.map((user, index) => {
              const reason = unavailable(user);
              const detail = [
                // The department text the user wrote helps tell people apart (ADR-0015).
                user.department,
                ...user.roles.map((role) => roleLabel(role, lang)),
              ].filter(Boolean);
              return (
                <li
                  key={user.id}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  aria-disabled={reason !== null}
                  onMouseEnter={() => reason === null && setActive(index)}
                  onClick={() => choose(user)}
                  className={`flex items-center gap-2 rounded-md px-2 py-1.5 ${
                    reason ? "cursor-default" : "cursor-pointer"
                  } ${index === active ? "bg-accent" : ""}`}
                >
                  <span
                    className={`min-w-0 flex-1 truncate ${
                      reason ? "text-muted-foreground" : "text-foreground"
                    }`}
                  >
                    {user.name}{" "}
                    <span className="font-mono text-muted-foreground">({user.loginId})</span>
                  </span>
                  <span className="whitespace-nowrap text-xs text-muted-foreground">
                    {reason ?? detail.join(", ")}
                  </span>
                </li>
              );
            })}
          </ul>
          <p aria-live="polite" className="px-2 text-xs text-muted-foreground">
            {results.state === "loading"
              ? t.searching
              : results.state === "failed"
                ? t.failed
                : results.items.length === 0
                  ? t.empty
                  : results.more
                    ? t.more
                    : ""}
          </p>
        </div>
      )}
    </div>
  );
}
