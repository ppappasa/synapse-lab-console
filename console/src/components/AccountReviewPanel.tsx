import { useCallback, useEffect, useRef, useState } from "react";
import { UserRound, UsersRound } from "lucide-react";
import type {
  AdminApiClient,
  AdminDeviceResetRequestDto,
  AdminReactivationRequestDto,
  AdminRecoveryRequestDto,
  AdminUserDeletionRequestDto,
  AdminUserListItemDto,
  GroupRequestDto,
} from "../lib/api-client";
import { describeFailure, type Failure } from "../lib/admin-errors";
import { localDayBoundary, periodRange, type Period } from "../lib/datetime";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { ApprovalDesk, type DeskItem } from "./ApprovalDesk";
import { DeviceResetDetail } from "./DeviceResetDetail";
import { FilterMenu } from "./FilterMenu";
import { GroupRequestDetail } from "./GroupRequestDetail";
import { PeriodFilter } from "./PeriodFilter";
import { ReactivationDetail } from "./ReactivationDetail";
import {
  HandedRecoveryDialog,
  RecoveryRequestDetail,
  type HandedRecovery,
} from "./RecoveryRequestDetail";
import type { BadgeVariant } from "./badge-variant";
import { PersonName } from "./ReviewPane";
import { SignupReviewDetail } from "./SignupReviewDetail";
import { ToolbarSearch } from "./ToolbarSearch";
import { Badge } from "./ui/badge";
import { useBulkApproval, type Refused } from "./useBulkApproval";
import { useReviewQueue, type QueuePage } from "./useReviewQueue";
import { UserDeletionDetail } from "./UserDeletionDetail";

/** The request kinds of the account & group queue. */
type RequestKind =
  | "signup"
  | "resubmit"
  | "reactivation"
  | "device_reset"
  | "recovery"
  | "deletion"
  | "group_create"
  | "group_delete";
/** `""` lists every permitted kind together. */
type KindFilter = "" | RequestKind;

const KIND_BADGE: Record<RequestKind, BadgeVariant> = {
  signup: "secondary",
  resubmit: "outline",
  reactivation: "outline",
  device_reset: "outline",
  recovery: "outline",
  deletion: "destructive",
  group_create: "secondary",
  group_delete: "destructive",
};

type AccountRow =
  | { kind: "signup"; key: string; user: AdminUserListItemDto }
  | { kind: "deletion"; key: string; request: AdminUserDeletionRequestDto }
  | { kind: "group"; key: string; request: GroupRequestDto }
  | { kind: "reactivation"; key: string; request: AdminReactivationRequestDto }
  | { kind: "device_reset"; key: string; request: AdminDeviceResetRequestDto }
  | { kind: "recovery"; key: string; request: AdminRecoveryRequestDto };

/** The screen as it was left, to come back to from another menu. */
export interface AccountReviewView {
  kind: KindFilter;
  search: string;
  query: string;
  period: Period;
  selectedKey: string | null;
}

export interface AccountReviewPanelProps {
  api: AdminApiClient;
  lang: ConsoleLanguage;
  /** The signed-in administrator's account ID: nobody decides their own request. */
  adminId: string;
  isSystemAdmin: boolean;
  /** Whether group requests may be listed on their own. */
  canManageUsers: boolean;
  /** Whether the caller decides requests for a forgotten password or login ID. */
  recoveryEnabled: boolean;
  /** Whether the caller decides account deletion requests. */
  deletionsEnabled: boolean;
  /** The polled pending count; when it moves, the queue reloads without announcing anything. */
  pendingCount: number | null;
  /** The counts may have moved: a decision was confirmed, or the list was refreshed. */
  onDecided: () => void;
  onError: (failure: Failure) => void;
  restore?: AccountReviewView;
  onView?: (view: AccountReviewView) => void;
}

// Waiting requests must not drop out of the default view, so the queue opens on all time.
const ALL_TIME: Period = { kind: "all" };

const isDeletion = (row: AccountRow) => row.kind === "deletion";

function requestKind(row: AccountRow): RequestKind {
  if (row.kind === "group") return row.request.kind === "DELETE" ? "group_delete" : "group_create";
  if (row.kind === "signup") return row.user.resubmitted ? "resubmit" : "signup";
  return row.kind;
}

/** `계정·그룹 결재`: signups, account requests and group requests, reviewed one after another. */
export function AccountReviewPanel({
  api,
  lang,
  adminId,
  isSystemAdmin,
  canManageUsers,
  recoveryEnabled,
  deletionsEnabled,
  pendingCount,
  onDecided,
  onError,
  restore,
  onView,
}: AccountReviewPanelProps) {
  const t = getMessages(lang);
  const p = t.pending;
  const [kind, setKind] = useState<KindFilter>(restore?.kind ?? "");
  const [search, setSearch] = useState(restore?.search ?? "");
  const [query, setQuery] = useState(restore?.query ?? "");
  const [period, setPeriod] = useState<Period>(restore?.period ?? ALL_TIME);
  const [handed, setHanded] = useState<HandedRecovery | null>(null);

  const fetchPage = useCallback(
    async (cursor: string | undefined): Promise<QueuePage<AccountRow>> => {
      const { from, to } = periodRange(period);
      const bounds = {
        q: query || undefined,
        from: localDayBoundary(from, "start"),
        to: localDayBoundary(to, "end"),
        cursor,
      };
      const page = <D, R extends AccountRow>(
        res: { items: D[]; nextCursor?: string | null; total: number },
        row: (item: D) => R
      ) => ({ ...res, items: res.items.map(row) });
      switch (kind) {
        case "": {
          // The merged queue; the server leaves out the kinds the caller may not decide.
          const res = await api.listUserQueue(bounds);
          const items = res.items.flatMap((entry): AccountRow[] => {
            if (entry.kind === "SIGNUP" && entry.user) return [signupRow(entry.user)];
            if (entry.kind === "DELETION" && entry.deletionRequest)
              return [requestRow("deletion", entry.deletionRequest)];
            if (entry.kind === "REACTIVATION" && entry.reactivationRequest)
              return [requestRow("reactivation", entry.reactivationRequest)];
            if (entry.kind === "DEVICE_RESET" && entry.deviceResetRequest)
              return [requestRow("device_reset", entry.deviceResetRequest)];
            if (entry.kind === "RECOVERY" && entry.recoveryRequest)
              return [requestRow("recovery", entry.recoveryRequest)];
            if (entry.groupRequest) return [requestRow("group", entry.groupRequest)];
            return [];
          });
          return { ...res, items };
        }
        case "signup":
        case "resubmit":
          return page(await api.listUsers({ ...bounds, status: "PENDING", kind }), signupRow);
        case "deletion":
          return page(await api.listUserDeletionRequests(bounds), (r) => requestRow("deletion", r));
        case "reactivation":
          return page(await api.listReactivationRequests(bounds), (r) =>
            requestRow("reactivation", r)
          );
        case "device_reset":
          return page(await api.listDeviceResetRequests(bounds), (r) =>
            requestRow("device_reset", r)
          );
        case "recovery":
          return page(await api.listRecoveryRequests(bounds), (r) => requestRow("recovery", r));
        case "group_create":
        case "group_delete":
          return page(
            await api.listGroupRequests({
              ...bounds,
              kind: kind === "group_create" ? "CREATE" : "DELETE",
              status: "PENDING",
            }),
            (r) => requestRow("group", r)
          );
      }
    },
    [api, kind, query, period]
  );

  const queue = useReviewQueue<AccountRow>({
    fetchPage,
    pendingCount,
    initialKey: restore?.selectedKey,
    onLoadFailed: (e, decided) => {
      if (decided) {
        // The decision went through; its list not loading must not read as the decision failing.
        const { title, details } = describeFailure(e, t.common.reloadFailed, lang);
        onError({ title, details: [t.common.changeApplied, ...details].slice(0, 3) });
      } else {
        const title =
          kind === "deletion" ? p.deletionLoadFailed : t.common.screenLoadFailed(t.rail.tabs.pending);
        onError(describeFailure(e, title, lang));
      }
    },
  });
  const { selected } = queue;

  const selectedKey = selected?.key ?? null;
  const report = useRef(onView);
  report.current = onView;
  useEffect(() => {
    report.current?.({ kind, search, query, period, selectedKey });
  }, [kind, search, query, period, selectedKey]);

  const bulk = useBulkApproval<AccountRow>({
    api,
    lang,
    queue,
    words: p,
    isDeletion,
    onDecided,
    onError,
    approve: async (rows) => {
      const signups = rows.flatMap((row) => (row.kind === "signup" ? [row.user] : []));
      const deletions = rows.flatMap((row) => (row.kind === "deletion" ? [row.request] : []));
      const refused: Refused[] = [];
      if (signups.length > 0) {
        const res = await api.bulkApprove({
          items: signups.map((u) => ({ userId: u.id, version: u.version })),
        });
        for (const r of res.results.filter((r) => !r.ok)) {
          const name = signups.find((u) => u.id === r.userId)?.loginId ?? r.userId;
          refused.push({ name, code: r.errorCode ?? "" });
        }
      }
      if (deletions.length > 0) {
        const res = await api.bulkApproveUserDeletions({
          items: deletions.map((d) => ({ userId: d.userId, requestId: d.id, version: d.version })),
        });
        for (const r of res.results.filter((r) => !r.ok)) {
          const name = deletions.find((d) => d.id === r.requestId)?.loginId ?? r.userId;
          refused.push({ name, code: r.errorCode ?? "" });
        }
      }
      return refused;
    },
  });

  const kindLabels: Record<KindFilter, string> = {
    "": p.kindAll,
    signup: p.kindSignup,
    resubmit: p.kindResubmit,
    reactivation: p.kindReactivation,
    device_reset: p.kindDeviceReset,
    recovery: p.kindRecovery,
    deletion: p.kindDeletion,
    group_create: p.kindGroupCreate,
    group_delete: p.kindGroupDelete,
  };
  const kindBadge = (of: RequestKind) => <Badge variant={KIND_BADGE[of]}>{kindLabels[of]}</Badge>;
  const kinds: KindFilter[] = [
    "",
    "signup",
    "resubmit",
    "reactivation",
    "device_reset",
    ...(recoveryEnabled ? (["recovery"] as const) : []),
    ...(deletionsEnabled ? (["deletion"] as const) : []),
    ...(canManageUsers ? (["group_create", "group_delete"] as const) : []),
  ];

  function itemOf(row: AccountRow): DeskItem {
    const badges = kindBadge(requestKind(row));
    if (row.kind === "group") {
      const { requestedName, requesterName, requesterLoginId, createdAt } = row.request;
      return {
        icon: <UsersRound />,
        title: requestedName,
        description: <PersonName name={requesterName} loginId={requesterLoginId} />,
        badges,
        requestedAt: createdAt,
      };
    }
    if (row.kind === "signup") {
      const { name, loginId, department, requestedGroup, createdAt } = row.user;
      return {
        icon: <UserRound />,
        title: <PersonName name={name} loginId={loginId} />,
        description: department ?? "-",
        badges: (
          <>
            {badges}
            {requestedGroup && (
              <Badge variant="outline" className="min-w-0 shrink">
                <span className="truncate">{requestedGroup.name}</span>
              </Badge>
            )}
          </>
        ),
        requestedAt: createdAt,
        pickLabel: p.selectAria(loginId),
      };
    }
    const { name, loginId, department, requestedAt } = row.request;
    const asked =
      row.kind === "recovery"
        ? row.request.kind === "PASSWORD"
          ? p.recoveryKindPassword
          : p.recoveryKindLoginId
        : null;
    return {
      icon: <UserRound />,
      title: <PersonName name={name} loginId={loginId} />,
      description: (
        <>
          {asked && (
            <>
              <span>{asked}</span>
              {" · "}
            </>
          )}
          <span>{department ?? "-"}</span>
        </>
      ),
      badges,
      requestedAt,
      pickLabel: isDeletion(row) ? p.selectAria(loginId) : undefined,
    };
  }

  function review(row: AccountRow) {
    const shared = {
      api,
      lang,
      onError,
      onDecided: () => {
        onDecided();
        return queue.settle(row.key);
      },
      onStale: () => {
        onDecided();
        return queue.drop(row.key);
      },
    };
    switch (row.kind) {
      case "signup":
        return (
          <SignupReviewDetail
            key={row.key}
            {...shared}
            item={row.user}
            onUnreadable={() => queue.select(null)}
          />
        );
      case "deletion":
        return <UserDeletionDetail key={row.key} {...shared} item={row.request} />;
      case "group":
        return <GroupRequestDetail key={row.key} {...shared} item={row.request} />;
      case "reactivation":
        return <ReactivationDetail key={row.key} {...shared} item={row.request} />;
      case "device_reset":
        return (
          <DeviceResetDetail
            key={row.key}
            {...shared}
            item={row.request}
            adminId={adminId}
            isSystemAdmin={isSystemAdmin}
          />
        );
      case "recovery":
        return (
          <RecoveryRequestDetail
            key={row.key}
            {...shared}
            item={row.request}
            adminId={adminId}
            isSystemAdmin={isSystemAdmin}
            onHanded={setHanded}
          />
        );
    }
  }

  const chosenDeletions = (bulk.confirming ?? []).flatMap((row) =>
    row.kind === "deletion" ? [row.request] : []
  );
  const owners = chosenDeletions.filter((d) => d.ownedSkillCount > 0 || d.ownedArtifactCount > 0);

  return (
    <>
      <ApprovalDesk
        title={p.title}
        lang={lang}
        queue={queue}
        itemOf={itemOf}
        empty={kind === "deletion" ? p.deletionEmpty : p.empty}
        bulkLabel={p.bulkApprove}
        bulkBusy={bulk.running}
        onBulkApprove={bulk.start}
        multi={bulk.multi}
        onMultiChange={bulk.setMulti}
        onRefresh={() => {
          onDecided();
          return queue.reload();
        }}
        toolbar={
          <>
            <div className="flex items-center gap-2">
              <ToolbarSearch
                value={search}
                onChange={setSearch}
                onSubmit={setQuery}
                placeholder={p.searchPlaceholder}
                ariaLabel={p.searchAria}
                lang={lang}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <FilterMenu<KindFilter>
                label={p.kindFilterLabel}
                menuLabel={p.kindAria}
                value={kind}
                options={kinds.map((value) => ({
                  value,
                  label: kindLabels[value],
                  // The kinds read in the menu as the pills they are in the list.
                  content: value ? kindBadge(value) : undefined,
                }))}
                onChange={(value) => {
                  queue.clear();
                  setKind(value);
                }}
              />
              <PeriodFilter
                label={p.periodLabel}
                menuLabel={p.periodAria}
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
          title={p.bulkDeletionTitle}
          description={p.bulkDeletionDesc(
            chosenDeletions.length,
            bulk.confirming.length - chosenDeletions.length
          )}
          confirmLabel={p.bulkDeletionConfirm}
          destructive
          requireReauth
          submitting={bulk.checking}
          errorMessage={bulk.modalError}
          lang={lang}
          onCancel={bulk.cancel}
          onConfirm={bulk.confirm}
        >
          {owners.length > 0 ? (
            <ul
              data-testid="bulk-owned"
              className="mt-3 flex flex-col gap-1 text-[12px] text-[var(--text-secondary)]"
            >
              {owners.map((d) => (
                <li key={d.id}>
                  <span className="font-mono">{d.loginId}</span>{" "}
                  {p.deletionOwned(d.ownedSkillCount, d.ownedArtifactCount)}
                </li>
              ))}
            </ul>
          ) : null}
        </ActionConfirmModal>
      )}
      {handed && (
        <HandedRecoveryDialog handed={handed} lang={lang} onClose={() => setHanded(null)} />
      )}
    </>
  );
}

function signupRow(user: AdminUserListItemDto): AccountRow {
  return { kind: "signup", key: `signup:${user.id}`, user };
}

/** A row of any other kind, keyed by kind so that no two kinds can share a key. */
function requestRow<K extends Exclude<AccountRow["kind"], "signup">>(
  kind: K,
  request: Extract<AccountRow, { kind: K }>["request"]
): AccountRow {
  return { kind, key: `${kind}:${request.id}`, request } as AccountRow;
}
