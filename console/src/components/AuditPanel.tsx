import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AdminApiClient, AuditCategory, AuditLogListResponse } from "../lib/api-client";
import { describeFailure, type Failure } from "../lib/admin-errors";
import {
  formatDateTime,
  formatDateTimeDetail,
  formatTimeWithSeconds,
  localDayBoundary,
  localDayOf,
  periodRange,
  type Period,
} from "../lib/datetime";
import { auditResultLabel, getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActorName } from "./ActorName";
import { auditResultVariant } from "./badge-variant";
import { FilterMenu } from "./FilterMenu";
import { InspectorPane } from "./InspectorPane";
import {
  DETAIL_FACTS,
  LedgerCell,
  LedgerDay,
  LedgerRow,
  LedgerTable,
  ScreenHeader,
} from "./ListScreen";
import { Pager, useCursorPager } from "./Pager";
import { PeriodFilter } from "./PeriodFilter";
import { ResizableSplit, WIDE_INSPECTOR_SIZE } from "./ResizableSplit";
import { ListToolbar, ToolbarSearch } from "./ToolbarSearch";

type AuditItem = AuditLogListResponse["items"][number];

/** Audit logs pile up, so the screen opens on the last 30 days, like the decision history. */
const DEFAULT_PERIOD: Period = { kind: "30d" };

const CATEGORIES: readonly AuditCategory[] = ["login", "account", "skill", "group", "settings"];

/** The audit log as it was left, to come back to with back and forward. */
export interface AuditPanelView {
  search: string;
  filters: {
    category: AuditCategory | "";
    outcome: "" | "success" | "failure" | "denied" | "revoked";
    period: Period;
    q: string;
    /** One actor's entries only, chosen from an entry's detail. */
    actor: { id: string; loginId?: string | null; name?: string | null } | null;
  };
  page: number;
  selected: AuditItem | null;
}

interface AuditPanelProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  restore?: AuditPanelView;
  onView?: (view: AuditPanelView) => void;
  onError: (failure: Failure) => void;
}

export function AuditPanel({ api, lang = "ko", restore, onView, onError }: AuditPanelProps) {
  // What the screen opened with; later changes of `restore` do not reset it.
  const [opened] = useState(() => restore);
  const [search, setSearch] = useState(opened?.search ?? "");
  const [filters, setFilters] = useState<AuditPanelView["filters"]>(
    opened?.filters ?? { category: "", outcome: "", period: DEFAULT_PERIOD, q: "", actor: null }
  );
  const [items, setItems] = useState<AuditItem[]>([]);
  const pager = useCursorPager();
  const [selected, setSelected] = useState<AuditItem | null>(opened?.selected ?? null);
  // A late answer for earlier filters must not overwrite the current list.
  const listSeq = useRef(0);
  const t = getMessages(lang);

  /** Loads page `index`. */
  const loadList = useCallback(
    async function loadPage(index = 0): Promise<void> {
      const seq = ++listSeq.current;
      // A preset counts from today at each load.
      const { from, to } = periodRange(filters.period);
      try {
        const fetchPage = (cursor: string | undefined) =>
          api.listAuditLogs({
            category: filters.category || undefined,
            outcome: filters.outcome || undefined,
            actor: filters.actor?.id,
            q: filters.q || undefined,
            from: localDayBoundary(from, "start"),
            to: localDayBoundary(to, "end"),
            cursor,
          });
        const res = await fetchPage(await pager.cursorUpTo(index, fetchPage));
        if (seq !== listSeq.current) return;
        if (!pager.loaded(index, res)) return loadPage(index - 1);
        setItems(res.items);
      } catch (e) {
        if (seq !== listSeq.current) return;
        // New filters that fail to load must not leave rows that do not match them.
        if (index === 0) {
          setItems([]);
          pager.loaded(0, { items: [], total: 0 });
        }
        onError(describeFailure(e, t.common.screenLoadFailed(t.audit.title), lang));
      }
    },
    [api, filters, lang, onError, pager.cursorUpTo, pager.loaded, t]
  );

  // The first load goes to the page the screen was left on; new filters start at the first.
  const firstLoad = useRef(loadList);
  useEffect(() => {
    void loadList(loadList === firstLoad.current ? (opened?.page ?? 0) : 0);
  }, [loadList]);

  useEffect(() => {
    onView?.({ search, filters, page: pager.page, selected });
  }, [search, filters, pager.page, selected]);

  function applyFilters(patch: Partial<AuditPanelView["filters"]>) {
    setFilters((prev) => ({ ...prev, ...patch }));
  }

  /** The action in words; a code without a name, from an older release, is shown as it is. */
  const actionName = (item: AuditItem) => t.account.actions[item.action] ?? item.action;

  /** `name(loginId)`, the internal ID once the account is gone, `-` when nobody had signed in. */
  function actorOf(item: AuditItem) {
    if (!item.actorLoginId) return <span className="font-mono">{item.actorId ?? "-"}</span>;
    return <ActorName actorLoginId={item.actorLoginId} actorName={item.actorName} lang={lang} />;
  }

  const columns = [
    { label: t.audit.colTime },
    { label: t.audit.colAction, className: "w-[21%]" },
    { label: t.audit.colCategory },
    { label: t.audit.colActor, className: "w-[21%]" },
    { label: t.audit.colTarget, className: "w-[21%]" },
    { label: t.audit.colResult },
  ];

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <ScreenHeader title={t.audit.title} description={t.audit.subtitle} />

      <ListToolbar>
        <FilterMenu
          label={t.audit.categoryLabel}
          menuLabel={t.audit.categoryAria}
          value={filters.category}
          options={[
            { value: "", label: t.audit.categoryAll },
            ...CATEGORIES.map((value) => ({ value, label: t.audit.categories[value] })),
          ]}
          onChange={(category) => applyFilters({ category })}
        />
        <FilterMenu
          label={t.audit.outcomeLabel}
          menuLabel={t.audit.outcomeAria}
          value={filters.outcome}
          options={[
            { value: "", label: t.audit.outcomeAll },
            { value: "success", label: t.audit.outcomeSuccess },
            { value: "failure", label: t.audit.outcomeFailure },
            { value: "denied", label: t.audit.outcomeDenied },
            { value: "revoked", label: t.audit.outcomeRevoked },
          ]}
          onChange={(outcome) => applyFilters({ outcome })}
        />
        <PeriodFilter
          label={t.audit.periodLabel}
          menuLabel={t.audit.periodAria}
          value={filters.period}
          initial={DEFAULT_PERIOD}
          onChange={(period) => applyFilters({ period })}
          lang={lang}
        />
        {filters.actor && (
          <Button
            variant="outline"
            className="max-w-[260px] bg-muted font-normal"
            title={t.audit.clearActor}
            onClick={() => applyFilters({ actor: null })}
          >
            <span className="text-muted-foreground">{t.audit.actorLabel}:</span>
            <span className="truncate font-medium">
              {filters.actor.loginId ? (
                <ActorName
                  actorLoginId={filters.actor.loginId}
                  actorName={filters.actor.name}
                  lang={lang}
                />
              ) : (
                filters.actor.id
              )}
            </span>
            <span className="sr-only">{t.audit.clearActor}</span>
            <XIcon data-icon="inline-end" aria-hidden="true" />
          </Button>
        )}
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          onSubmit={(q) => applyFilters({ q })}
          placeholder={t.audit.searchPlaceholder}
          ariaLabel={t.audit.searchAria}
          lang={lang}
        />
      </ListToolbar>

      <ResizableSplit
        open={selected !== null}
        onClose={() => setSelected(null)}
        closeLabel={t.common.closeDetail}
        storageKey="console:inspector-width"
        {...WIDE_INSPECTOR_SIZE}
        ariaLabel={t.audit.inspectorResizeLabel}
        resizeTitle={t.common.dragToResizeTitle}
        left={
          <div className="ledger-pane min-h-0 min-w-0">
            <div className="ledger-scroll">
              <LedgerTable dense columns={columns} empty={items.length === 0 && t.audit.empty}>
                {items.map((item, i) => {
                  // Grouped by the reader's own days; a page that starts mid-day names it again.
                  const day = localDayOf(item.createdAt) ?? item.createdAt;
                  const before = items[i - 1];
                  const newDay =
                    !before || (localDayOf(before.createdAt) ?? before.createdAt) !== day;
                  return (
                    <Fragment key={item.id}>
                      {newDay && <LedgerDay day={day} columns={columns.length} />}
                      <LedgerRow
                        selected={selected?.id === item.id}
                        onSelect={() => setSelected(item)}
                      >
                        <LedgerCell className="tabular-nums text-muted-foreground">
                          <time
                            dateTime={item.createdAt}
                            title={formatDateTimeDetail(item.createdAt)}
                          >
                            {formatTimeWithSeconds(item.createdAt)}
                          </time>
                        </LedgerCell>
                        <LedgerCell className="font-medium">{actionName(item)}</LedgerCell>
                        <LedgerCell className="ledger-keep text-muted-foreground">
                          {item.category ? t.audit.categories[item.category] : "-"}
                        </LedgerCell>
                        <LedgerCell>{actorOf(item)}</LedgerCell>
                        <LedgerCell>{item.targetName ?? item.targetId ?? "-"}</LedgerCell>
                        <LedgerCell className="ledger-keep">
                          <Badge variant={auditResultVariant(item.result)}>
                            {auditResultLabel(item.result, lang)}
                          </Badge>
                        </LedgerCell>
                      </LedgerRow>
                    </Fragment>
                  );
                })}
              </LedgerTable>
            </div>
            <Pager
              pager={pager}
              onPage={(index) => void loadList(index)}
              onRefresh={() => loadList(pager.page)}
              lang={lang}
            />
          </div>
        }
        right={
          selected ? (
            <InspectorPane
              header={
                <div>
                  <Badge variant={auditResultVariant(selected.result)}>
                    {auditResultLabel(selected.result, lang)}
                  </Badge>
                  <h2 className="mt-1.5 text-lg font-semibold tracking-tight break-words">
                    {actionName(selected)}
                  </h2>
                  <p className="text-sm tabular-nums text-muted-foreground">
                    <time
                      dateTime={selected.createdAt}
                      title={formatDateTimeDetail(selected.createdAt)}
                    >
                      {localDayOf(selected.createdAt)} {formatTimeWithSeconds(selected.createdAt)}
                    </time>
                  </p>
                </div>
              }
              footer={
                selected.actorId && filters.actor?.id !== selected.actorId ? (
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() =>
                      applyFilters({
                        actor: {
                          id: selected.actorId!,
                          loginId: selected.actorLoginId,
                          name: selected.actorName,
                        },
                      })
                    }
                  >
                    {t.audit.onlyThisActor}
                  </Button>
                ) : undefined
              }
            >
              <div className="flex flex-col gap-4">
                <section aria-label={t.audit.factsTitle}>
                  <h3 className="mb-2 text-sm font-medium">{t.audit.factsTitle}</h3>
                  <dl className={DETAIL_FACTS}>
                    <dt className="text-muted-foreground">{t.audit.actorLabel}</dt>
                    <dd className="break-all">
                      {actorOf(selected)}
                      {selected.actorLoginId && <InternalId id={selected.actorId} />}
                    </dd>
                    <dt className="text-muted-foreground">{t.audit.targetLabel}</dt>
                    <dd className="break-all">
                      {selected.targetName ?? selected.targetId ?? "-"}
                      {selected.targetName && <InternalId id={selected.targetId} />}
                    </dd>
                    <dt className="text-muted-foreground">{t.audit.targetTypeLabel}</dt>
                    <dd className="break-all font-mono">{selected.targetType}</dd>
                    <dt className="text-muted-foreground">{t.audit.actionCodeLabel}</dt>
                    <dd className="break-all font-mono">{selected.action}</dd>
                    <dt className="text-muted-foreground">{t.audit.logIdLabel}</dt>
                    <dd className="break-all font-mono">{selected.id}</dd>
                  </dl>
                </section>
                <RecordedValues metadata={selected.metadata} lang={lang} />
                <p className="border-t pt-4 text-xs text-muted-foreground">
                  {t.audit.appendOnlyNotice}
                </p>
              </div>
            </InspectorPane>
          ) : (
            <InspectorPane />
          )
        }
      />
    </section>
  );
}

function InternalId({ id }: { id?: string | null }) {
  return id ? <span className="block font-mono text-xs text-muted-foreground">{id}</span> : null;
}

/** What the server kept with the entry, as names and plain text values. */
function RecordedValues({ metadata, lang }: { metadata: unknown; lang: ConsoleLanguage }) {
  const t = getMessages(lang).audit;
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) return null;
  // A value the entry left empty says nothing.
  const entries = Object.entries(metadata).filter(([, value]) => value !== null);
  if (entries.length === 0) return null;

  function show(value: unknown): string {
    if (typeof value === "string") return formatDateTime(value);
    if (typeof value === "boolean") return value ? t.yes : t.no;
    if (Array.isArray(value) && value.every((v) => typeof v !== "object")) {
      return value.length > 0 ? value.map(show).join(", ") : "-";
    }
    return typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
  }

  return (
    <section aria-label={t.recordedTitle} className="border-t pt-4">
      <h3 className="mb-2 text-sm font-medium">{t.recordedTitle}</h3>
      <dl className={DETAIL_FACTS}>
        {entries.map(([key, value]) => {
          const name = Object.hasOwn(t.recorded, key) ? t.recorded[key] : undefined;
          return (
            <Fragment key={key}>
              <dt className={`break-words text-muted-foreground ${name ? "" : "font-mono"}`}>
                {name ?? key}
              </dt>
              <dd className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                {show(value)}
              </dd>
            </Fragment>
          );
        })}
      </dl>
    </section>
  );
}
