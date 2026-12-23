import { useCallback, useState } from "react";
import { Package, ShieldAlert, Terminal } from "lucide-react";
import type {
  AdminApiClient,
  AdminSkillDeletionRequestDto,
  AdminSkillReviewItemDto,
} from "../lib/api-client";
import { describeFailure, type Failure } from "../lib/admin-errors";
import { localDayBoundary, periodRange, type Period } from "../lib/datetime";
import { getMessages, skillRequestKindLabel, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { ApprovalDesk, type DeskItem } from "./ApprovalDesk";
import { FilterMenu } from "./FilterMenu";
import { PeriodFilter } from "./PeriodFilter";
import { PersonName } from "./ReviewPane";
import { SkillDeletionDetail } from "./SkillDeletionDetail";
import { SkillVersionReview } from "./SkillVersionReview";
import { ToolbarSearch } from "./ToolbarSearch";
import { Badge } from "./ui/badge";
import { useBulkApproval, type Refused } from "./useBulkApproval";
import { useReviewQueue, type QueuePage } from "./useReviewQueue";

export interface SkillReviewPanelProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  /** Called after the server confirms a decision, so counts can be refreshed. */
  onDecided?: () => void;
  onError: (failure: Failure) => void;
  /** The polled pending count; when it moves, the queue reloads without announcing anything. */
  pendingCount?: number | null;
  /** Deletion requests are listed too. Deputy approvers cannot decide them, so they are off. */
  deletionsEnabled?: boolean;
}

/** One row of the queue: a share request, or a deletion request (issue #61). */
type SkillRow =
  | { kind: "version"; key: string; item: AdminSkillReviewItemDto }
  | { kind: "deletion"; key: string; item: AdminSkillDeletionRequestDto };

type KindFilter = "" | "new_skill" | "new_version" | "deletion";

// A waiting request must not drop out of the default view, so the queue opens on all time.
const ALL_TIME: Period = { kind: "all" };

const isDeletion = (row: SkillRow) => row.kind === "deletion";

/** The skill's name, with the group when the version waits for each group separately. */
const reviewName = (item: AdminSkillReviewItemDto) =>
  item.groupName ? `${item.skillName} (${item.groupName})` : item.skillName;

/** `콘텐츠 결재`: share and deletion requests, reviewed one after another. */
export function SkillReviewPanel({
  api,
  lang = "ko",
  onDecided,
  onError,
  pendingCount = null,
  deletionsEnabled = false,
}: SkillReviewPanelProps) {
  const t = getMessages(lang);
  const r = t.reviews;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("");
  const [period, setPeriod] = useState<Period>(ALL_TIME);

  const fetchPage = useCallback(
    async (cursor: string | undefined): Promise<QueuePage<SkillRow>> => {
      const { from, to } = periodRange(period);
      const bounds = {
        q: query || undefined,
        from: localDayBoundary(from, "start"),
        to: localDayBoundary(to, "end"),
        cursor,
      };
      if (kind === "") {
        // The merged queue; the server leaves deletion requests out for deputies.
        const res = await api.listSkillQueue(bounds);
        const items = res.items.flatMap((entry): SkillRow[] => {
          if (entry.kind === "DELETION" && entry.deletionRequest)
            return [deletionRow(entry.deletionRequest)];
          if (entry.kind === "VERSION" && entry.versionRequest)
            return [versionRow(entry.versionRequest)];
          return [];
        });
        return { ...res, items };
      }
      if (kind === "deletion") {
        const res = await api.listSkillDeletionRequests(bounds);
        return { ...res, items: res.items.map(deletionRow) };
      }
      const res = await api.listSkillReviews({ ...bounds, kind });
      return { ...res, items: res.items.map(versionRow) };
    },
    [api, kind, query, period]
  );

  const queue = useReviewQueue<SkillRow>({
    fetchPage,
    pendingCount,
    onLoadFailed: (e, decided) => {
      if (decided) {
        // The decision went through; its list not loading must not read as the decision failing.
        const { title, details } = describeFailure(e, t.common.reloadFailed, lang);
        onError({ title, details: [t.common.changeApplied, ...details].slice(0, 3) });
      } else {
        onError(describeFailure(e, kind === "deletion" ? r.deletionLoadFailed : r.loadFailed, lang));
      }
    },
  });
  const { selected } = queue;

  const bulk = useBulkApproval<SkillRow>({
    api,
    lang,
    queue,
    words: r,
    isDeletion,
    onDecided: () => onDecided?.(),
    onError,
    approve: async (rows) => {
      const versions = rows.flatMap((row) => (row.kind === "version" ? [row.item] : []));
      const deletions = rows.flatMap((row) => (row.kind === "deletion" ? [row.item] : []));
      const refused: Refused[] = [];
      if (versions.length > 0) {
        const res = await api.bulkApproveSkillVersions({
          items: versions.map((item) => ({
            skillId: item.skillId,
            versionId: item.versionId,
            version: item.groupId ? (item.groupReviewVersion ?? item.version) : item.version,
            ...(item.groupId ? { groupId: item.groupId } : {}),
          })),
        });
        for (const result of res.results.filter((result) => !result.ok)) {
          const item = versions.find(
            (v) =>
              v.versionId === result.versionId && (v.groupId ?? null) === (result.groupId ?? null)
          );
          refused.push({
            name: item ? reviewName(item) : result.versionId,
            code: result.errorCode ?? "",
          });
        }
      }
      if (deletions.length > 0) {
        const res = await api.bulkApproveSkillDeletions({
          items: deletions.map((item) => ({
            skillId: item.skillId,
            requestId: item.id,
            version: item.version,
          })),
        });
        for (const result of res.results.filter((result) => !result.ok)) {
          const name = deletions.find((item) => item.id === result.requestId)?.skillName;
          refused.push({ name: name ?? result.requestId, code: result.errorCode ?? "" });
        }
      }
      return refused;
    },
  });

  function itemOf(row: SkillRow): DeskItem {
    if (row.kind === "deletion") {
      const { skillName, requestedByLoginId, ownerLoginId, ownerName, requestedAt } = row.item;
      return {
        icon: <Package />,
        title: skillName,
        mono: true,
        // The request names only the requester's login ID; the name is the owner's, so it is shown
        // when they are the same.
        description: (
          <PersonName
            name={!requestedByLoginId || requestedByLoginId === ownerLoginId ? ownerName : null}
            loginId={requestedByLoginId ?? ownerLoginId}
          />
        ),
        badges: <Badge variant="destructive">{r.kindDeletion}</Badge>,
        requestedAt,
        pickLabel: r.selectAria(skillName),
      };
    }
    const item = row.item;
    return {
      icon: <Package />,
      title: item.skillName,
      mono: true,
      description: (
        <PersonName
          name={item.publisherLoginId ? item.publisherName : item.ownerName}
          loginId={item.publisherLoginId ?? item.ownerLoginId}
        />
      ),
      badges: (
        <>
          <Badge variant={item.requestKind === "NEW_SKILL" ? "secondary" : "outline"}>
            {skillRequestKindLabel(item.requestKind, lang)}
          </Badge>
          {/* A secret-scan warning calls for a closer look, so it gives way last. */}
          {item.scanWarningCount > 0 && (
            <Badge variant="destructive">
              <ShieldAlert aria-hidden="true" />
              <span>{r.scanWarningBadge(item.scanWarningCount)}</span>
            </Badge>
          )}
          {item.hasScripts && (
            <Badge variant="outline" className="min-w-0 shrink">
              <Terminal aria-hidden="true" className="shrink-0" />
              <span className="truncate">{r.scriptsBadge}</span>
            </Badge>
          )}
          {item.groupName && (
            <Badge variant="outline" className="min-w-0 shrink">
              <span className="truncate">{item.groupName}</span>
            </Badge>
          )}
        </>
      ),
      requestedAt: item.requestedAt,
      pickLabel: r.selectAria(reviewName(item)),
    };
  }

  function review(row: SkillRow) {
    const shared = {
      api,
      lang,
      onError,
      onDecided: () => {
        onDecided?.();
        return queue.settle(row.key);
      },
      onStale: () => {
        onDecided?.();
        return queue.drop(row.key);
      },
    };
    return row.kind === "deletion" ? (
      <SkillDeletionDetail key={row.key} {...shared} item={row.item} />
    ) : (
      <SkillVersionReview
        key={row.key}
        {...shared}
        item={row.item}
        onUnreadable={() => queue.select(null)}
      />
    );
  }

  const chosenDeletions = (bulk.confirming ?? []).filter(isDeletion).length;

  return (
    <>
      <ApprovalDesk
        title={r.title}
        lang={lang}
        queue={queue}
        itemOf={itemOf}
        empty={
          kind === "deletion" ? r.deletionEmpty : kind === "" && deletionsEnabled ? r.emptyAll : r.empty
        }
        bulkLabel={r.bulkApprove}
        bulkBusy={bulk.running}
        onBulkApprove={bulk.start}
        multi={bulk.multi}
        onMultiChange={bulk.setMulti}
        onRefresh={() => {
          onDecided?.();
          return queue.reload();
        }}
        toolbar={
          <>
            <div className="flex items-center gap-2">
              <ToolbarSearch
                value={search}
                onChange={setSearch}
                onSubmit={setQuery}
                placeholder={r.searchPlaceholder}
                ariaLabel={r.searchAria}
                lang={lang}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <FilterMenu<KindFilter>
                label={r.kindFilterLabel}
                menuLabel={r.kindAria}
                value={kind}
                options={[
                  { value: "", label: r.kindAll },
                  // The kinds read in the menu as the pills they are in the list.
                  ...(["new_skill", "new_version"] as const).map((value) => {
                    const label = skillRequestKindLabel(
                      value === "new_skill" ? "NEW_SKILL" : "NEW_VERSION",
                      lang
                    );
                    return {
                      value,
                      label,
                      content: <Badge variant={value === "new_skill" ? "secondary" : "outline"}>{label}</Badge>,
                    };
                  }),
                  ...(deletionsEnabled
                    ? [
                        {
                          value: "deletion" as const,
                          label: r.kindDeletion,
                          content: <Badge variant="destructive">{r.kindDeletion}</Badge>,
                        },
                      ]
                    : []),
                ]}
                onChange={(value) => {
                  queue.clear();
                  setKind(value);
                }}
              />
              <PeriodFilter
                label={r.periodLabel}
                menuLabel={r.periodAria}
                value={period}
                initial={ALL_TIME}
                onChange={setPeriod}
                lang={lang}
              />
            </div>
          </>
        }
      >
        {selected && review(selected)}
      </ApprovalDesk>
      {bulk.confirming && (
        <ActionConfirmModal
          title={r.bulkDeletionTitle}
          description={r.bulkDeletionDesc(chosenDeletions, bulk.confirming.length - chosenDeletions)}
          confirmLabel={r.bulkDeletionConfirm}
          destructive
          requireReauth
          submitting={bulk.checking}
          errorMessage={bulk.modalError}
          lang={lang}
          onCancel={bulk.cancel}
          onConfirm={bulk.confirm}
        />
      )}
    </>
  );
}

/** A version can wait once per target group, each a request of its own. */
function versionRow(item: AdminSkillReviewItemDto): SkillRow {
  const key = item.groupId ? `${item.versionId}:${item.groupId}` : item.versionId;
  return { kind: "version", key, item };
}

function deletionRow(item: AdminSkillDeletionRequestDto): SkillRow {
  return { kind: "deletion", key: `deletion:${item.id}`, item };
}
