import { useCallback, useEffect, useRef, useState } from "react";
import { Crown, OctagonAlert, Plus, Trash2, UserPlus } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ApiClientError,
  type AdminApiClient,
  type GroupCandidateDto,
  type GroupDetailResponse,
  type GroupRequestDto,
  type GroupSummaryCountsResponse,
  type GroupSummaryDto,
} from "../lib/api-client";
import { describeFailure, errorMessage, isConflict, type Failure } from "../lib/admin-errors";
import { countLabel, getMessages, type ConsoleLanguage } from "../lib/i18n";
import { isImeComposing } from "../lib/ime";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { BusyButton } from "./BusyButton";
import { CandidateSearchInput } from "./CandidateSearchInput";
import { ConsoleDialog } from "./ConsoleDialog";
import { DecisionFlow } from "./DecisionFlow";
import { FilterMenu } from "./FilterMenu";
import { InspectorPane } from "./InspectorPane";
import { LedgerCell, LedgerRow, LedgerTable, ScreenHeader } from "./ListScreen";
import { Pager, useCursorPager } from "./Pager";
import { ResizableSplit, WIDE_INSPECTOR_SIZE } from "./ResizableSplit";
import { ConditionalStatusBanner, HeaderSummaryPill } from "./SummaryHeaderStrip";
import { Timestamp } from "./Timestamp";
import { ListToolbar, ToolbarSearch } from "./ToolbarSearch";

/** The group screen as it was left, to come back to with back and forward. */
export interface GroupsPanelView {
  view: ViewFilter;
  leaderFilter: LeaderFilter;
  statusFilter: StatusFilter;
  search: string;
  query: string;
  page: number;
  selectedId: string | null;
}

export interface GroupsPanelProps {
  restore?: GroupsPanelView;
  onView?: (view: GroupsPanelView) => void;
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  /** `SYSTEM_ADMIN` or `USER_ADMIN` can directly create/delete groups and assign initial leaders. */
  isGroupAdmin: boolean;
  /** Whether the signed-in user currently leads at least one group. */
  isGroupLeader: boolean;
  /** True for `SYSTEM_ADMIN` / `USER_ADMIN` / `AUDITOR` (may inspect any group's decision flow). */
  canReadGroupFlow?: boolean;
  /** True for `SYSTEM_ADMIN` / `SKILL_ADMIN` (may open any deployed skill from any group). */
  canManageSkills?: boolean;
  /** Optional group ID to open immediately (e.g. from decision history). */
  initialGroupId?: string;
  /** Navigate to the Users tab with the clicked member opened. */
  onOpenUser?: (userId: string) => void;
  /** Navigate to the Skills tab with the clicked deployed skill opened. */
  onOpenSkill?: (skillId: string) => void;
  /** Called after group/leader/request mutations so sidebar counts & `me.leaderGroups` stay fresh. */
  onChanged?: () => void;
  onError: (failure: Failure) => void;
}

type ViewFilter = "all" | "mine" | "leading" | "requests";
type LeaderFilter = "" | "true" | "false";
type StatusFilter = "" | "active" | "disabled" | "deleted";

type GroupFormModal =
  | { kind: "create" }
  | { kind: "request" }
  | { kind: "edit"; group: GroupSummaryDto };

type ConfirmAction =
  | { kind: "delete"; group: GroupSummaryDto }
  | { kind: "request-delete"; group: GroupSummaryDto }
  | { kind: "disable" | "enable"; group: GroupSummaryDto };

/**
 * 운영 > 그룹 (Proposal A: standard ledger + inline `InspectorPane`).
 * Visible to every signed-in `ACTIVE` user; available actions follow `isGroupAdmin` and `group.isLeader`.
 */
export function GroupsPanel({
  api,
  lang = "ko",
  isGroupAdmin,
  isGroupLeader,
  canReadGroupFlow,
  canManageSkills = false,
  initialGroupId,
  restore,
  onView,
  onOpenUser,
  onOpenSkill,
  onChanged,
  onError,
}: GroupsPanelProps) {
  const t = getMessages(lang);
  const g = t.groups;

  // What the screen opened with; later changes of `restore` do not reset it.
  const [opened] = useState(() => restore);
  const [view, setView] = useState<ViewFilter>(opened?.view ?? (isGroupAdmin ? "all" : "mine"));
  const [leaderFilter, setLeaderFilter] = useState<LeaderFilter>(opened?.leaderFilter ?? "");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(opened?.statusFilter ?? "");
  const [search, setSearch] = useState(opened?.search ?? "");
  const [query, setQuery] = useState(opened?.query ?? "");

  const [groups, setGroups] = useState<GroupSummaryDto[]>([]);
  const [requests, setRequests] = useState<GroupRequestDto[]>([]);
  const [summary, setSummary] = useState<GroupSummaryCountsResponse | null>(null);
  const pager = useCursorPager();
  const [selectedId, setSelectedId] = useState<string | null>(opened?.selectedId ?? null);
  const [detail, setDetail] = useState<GroupDetailResponse | null>(null);

  // Inline leader / member editing state inside the inspector
  const [editingLeader, setEditingLeader] = useState(false);
  const [leaderCandidate, setLeaderCandidate] = useState<GroupCandidateDto | null>(null);
  const [memberCandidate, setMemberCandidate] = useState<GroupCandidateDto | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Form modal (create / request create / edit)
  const [formModal, setFormModal] = useState<GroupFormModal | null>(null);
  const [formName, setFormName] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formReason, setFormReason] = useState("");
  const [formRequestLeader, setFormRequestLeader] = useState(true);
  const [formInitialLeader, setFormInitialLeader] = useState<GroupCandidateDto | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);

  // Destructive confirm modal (delete / request delete)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const formNameInput = useRef<HTMLInputElement>(null);
  const listSeq = useRef(0);
  const detailSeq = useRef(0);
  const summarySeq = useRef(0);

  const loadSummary = useCallback(async () => {
    const seq = ++summarySeq.current;
    try {
      const res = await api.getGroupSummary();
      if (seq === summarySeq.current) {
        setSummary(res);
      }
    } catch (e) {
      if (seq === summarySeq.current) {
        onError(describeFailure(e, g.summaryLoadFailed, lang));
      }
    }
  }, [api, lang, onError, g.summaryLoadFailed]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const loadList = useCallback(
    async function loadPage(index = 0): Promise<void> {
      const seq = ++listSeq.current;
      try {
        if (view === "requests") {
          const fetchPage = (cursor: string | undefined) =>
            api.listGroupRequests({
              mine: true,
              q: query || undefined,
              cursor,
            });
          const res = await fetchPage(await pager.cursorUpTo(index, fetchPage));
          if (seq !== listSeq.current) return;
          if (!pager.loaded(index, res)) return loadPage(index - 1);
          setRequests(res.items);
          return;
        }
        const viewParam: "all" | "led" | "member" =
          view === "leading" ? "led" : view === "mine" ? "member" : "all";
        const leaderParam =
          leaderFilter === "true"
            ? "assigned"
            : leaderFilter === "false"
              ? "unassigned"
              : undefined;
        const fetchPage = (cursor: string | undefined) =>
          api.listGroups({
            q: query || undefined,
            view: viewParam,
            leader: leaderParam,
            status: statusFilter || undefined,
            cursor,
          });
        const res = await fetchPage(await pager.cursorUpTo(index, fetchPage));
        if (seq !== listSeq.current) return;
        if (!pager.loaded(index, res)) return loadPage(index - 1);
        setGroups(res.items);
      } catch (e) {
        if (seq === listSeq.current) {
          onError(
            describeFailure(e, view === "requests" ? g.requestsLoadFailed : g.loadFailed, lang)
          );
        }
      }
    },
    [api, view, leaderFilter, statusFilter, query, lang, onError, pager.cursorUpTo, pager.loaded, g.loadFailed, g.requestsLoadFailed]
  );

  // The first load goes to the page the screen was left on; new filters start at the first.
  const firstLoad = useRef(loadList);
  useEffect(() => {
    void loadList(loadList === firstLoad.current ? (opened?.page ?? 0) : 0);
  }, [loadList]);

  useEffect(() => {
    onView?.({ view, leaderFilter, statusFilter, search, query, page: pager.page, selectedId });
  }, [view, leaderFilter, statusFilter, search, query, pager.page, selectedId]);

  const loadDetail = useCallback(
    async (groupId: string, groupName?: string) => {
      const seq = ++detailSeq.current;
      try {
        const res = await api.getGroupDetail(groupId);
        if (seq === detailSeq.current) {
          setDetail(res);
          setEditingLeader(false);
          setLeaderCandidate(null);
          setMemberCandidate(null);
        }
      } catch (e) {
        if (seq !== detailSeq.current) return;
        setSelectedId(null);
        setDetail(null);
        onError(describeFailure(e, g.detailLoadFailed(groupName ?? groupId), lang));
      }
    },
    [api, lang, onError, g.detailLoadFailed]
  );

  useEffect(() => {
    if (initialGroupId) {
      setSelectedId(initialGroupId);
      void loadDetail(initialGroupId);
    }
  }, [initialGroupId, loadDetail]);

  useEffect(() => {
    if (opened?.selectedId) void loadDetail(opened.selectedId);
  }, []);

  function selectGroup(group: GroupSummaryDto) {
    setSelectedId(group.id);
    setDetail(null);
    setEditingLeader(false);
    setLeaderCandidate(null);
    setMemberCandidate(null);
    void loadDetail(group.id, group.name);
  }

  function closeInspector() {
    detailSeq.current += 1;
    setSelectedId(null);
    setDetail(null);
    setEditingLeader(false);
    setLeaderCandidate(null);
    setMemberCandidate(null);
  }

  function openFormModal(next: GroupFormModal) {
    setFormError(null);
    if (next.kind === "edit") {
      setFormName(next.group.name);
      setFormDesc(next.group.description ?? "");
      setFormReason("");
      setFormInitialLeader(null);
    } else {
      setFormName("");
      setFormDesc("");
      setFormReason("");
      setFormRequestLeader(true);
      setFormInitialLeader(null);
    }
    setFormModal(next);
  }

  async function submitFormModal() {
    if (!formModal || formBusy) return;
    const name = formName.trim();
    const description = formDesc.trim();
    if (!name) return;
    if (formModal.kind === "request" && !formReason.trim()) return;

    setFormBusy(true);
    setFormError(null);
    try {
      if (formModal.kind === "create") {
        const created = await api.createGroup({
          name,
          description: description || undefined,
          leaderUserId: formInitialLeader?.id ?? undefined,
        });
        setFormModal(null);
        setSelectedId(created.group.id);
        setDetail(created);
        onChanged?.();
        await Promise.all([loadList(pager.page), loadSummary()]);
      } else if (formModal.kind === "request") {
        await api.createGroupRequest({
          name,
          description: description || undefined,
          reason: formReason.trim(),
          requestLeader: formRequestLeader,
        });
        setFormModal(null);
        onChanged?.();
        setView("requests");
        await Promise.all([loadList(0), loadSummary()]);
      } else {
        const updated = await api.updateGroup(formModal.group.id, {
          name,
          description,
          version: formModal.group.version,
        });
        setFormModal(null);
        setDetail(updated);
        onChanged?.();
        await Promise.all([loadList(pager.page), loadSummary()]);
      }
    } catch (e) {
      if (formModal.kind === "edit" && isConflict(e)) {
        setFormModal(null);
        onError(describeFailure(e, g.updateFailed(formModal.group.name), lang));
        await Promise.all([
          loadList(pager.page),
          loadDetail(formModal.group.id, formModal.group.name),
          loadSummary(),
        ]);
      } else {
        setFormError(errorMessage(e, t.common.requestFailed, lang));
      }
    } finally {
      setFormBusy(false);
    }
  }

  async function saveLeader(targetUserId: string) {
    if (!detail || busyKey) return;
    setBusyKey(`leader:${targetUserId}`);
    try {
      const updated = await api.updateGroupLeader(detail.group.id, {
        userId: targetUserId,
        version: detail.group.version,
      });
      setDetail(updated);
      setEditingLeader(false);
      setLeaderCandidate(null);
      onChanged?.();
      await Promise.all([loadList(pager.page), loadSummary()]);
    } catch (e) {
      onError(describeFailure(e, g.leaderUpdateFailed(detail.group.name), lang));
      if (isConflict(e)) {
        await Promise.all([
          loadList(pager.page),
          loadDetail(detail.group.id, detail.group.name),
          loadSummary(),
        ]);
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function addMember() {
    if (!detail || !memberCandidate || busyKey) return;
    setBusyKey("add-member");
    try {
      const updated = await api.addGroupMember(detail.group.id, memberCandidate.id);
      setDetail(updated);
      setMemberCandidate(null);
      onChanged?.();
      await Promise.all([loadList(pager.page), loadSummary()]);
    } catch (e) {
      onError(describeFailure(e, g.memberAddFailed, lang));
    } finally {
      setBusyKey(null);
    }
  }

  async function removeMember(userId: string, loginId: string) {
    if (!detail || busyKey) return;
    setBusyKey(`remove:${userId}`);
    try {
      const updated = await api.removeGroupMember(detail.group.id, userId);
      setDetail(updated);
      onChanged?.();
      await Promise.all([loadList(pager.page), loadSummary()]);
    } catch (e) {
      onError(describeFailure(e, g.memberRemoveFailed(loginId), lang));
    } finally {
      setBusyKey(null);
    }
  }

  async function withdrawRequest(req: GroupRequestDto) {
    if (busyKey) return;
    setBusyKey(`withdraw:${req.id}`);
    try {
      await api.withdrawGroupRequest(req.id);
      onChanged?.();
      await Promise.all([loadList(pager.page), loadSummary()]);
    } catch (e) {
      onError(describeFailure(e, g.requestWithdrawFailed, lang));
      if (e instanceof ApiClientError && (e.status === 409 || e.status === 404)) {
        await Promise.all([loadList(pager.page), loadSummary()]);
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function handleConfirmDestructive(payload: { reason: string; reauthPassword: string }) {
    if (!confirmAction || confirmBusy) return;
    setConfirmBusy(true);
    setConfirmError(null);
    try {
      if (confirmAction.kind === "delete") {
        await api.reauth(payload.reauthPassword);
        await api.deleteGroup(confirmAction.group.id, {
          version: confirmAction.group.version,
          reason: payload.reason,
        });
        setConfirmAction(null);
        closeInspector();
        onChanged?.();
        await Promise.all([loadList(pager.page), loadSummary()]);
      } else if (confirmAction.kind === "disable" || confirmAction.kind === "enable") {
        const updated = await api.setGroupDisabled(
          confirmAction.group.id,
          confirmAction.kind === "disable",
          confirmAction.group.version,
          payload.reason
        );
        setConfirmAction(null);
        setDetail(updated);
        onChanged?.();
        await Promise.all([loadList(pager.page), loadSummary()]);
      } else {
        await api.createGroupDeletionRequest(confirmAction.group.id, {
          reason: payload.reason,
        });
        setConfirmAction(null);
        onChanged?.();
        await Promise.all([
          loadList(pager.page),
          loadDetail(confirmAction.group.id, confirmAction.group.name),
          loadSummary(),
        ]);
      }
    } catch (e) {
      if (isConflict(e)) {
        setConfirmAction(null);
        onError(
          describeFailure(
            e,
            confirmFailedTitle(confirmAction),
            lang
          )
        );
        await Promise.all([
          loadList(pager.page),
          loadDetail(confirmAction.group.id, confirmAction.group.name),
          loadSummary(),
        ]);
      } else {
        setConfirmError(errorMessage(e, t.common.requestFailed, lang));
      }
    } finally {
      setConfirmBusy(false);
    }
  }

  function confirmFailedTitle(action: ConfirmAction): string {
    switch (action.kind) {
      case "delete":
        return g.deleteFailed(action.group.name);
      case "request-delete":
        return g.requestDeleteFailed(action.group.name);
      case "disable":
        return g.disableFailed(action.group.name);
      case "enable":
        return g.enableFailed(action.group.name);
    }
  }

  function confirmCopy(action: ConfirmAction) {
    const name = action.group.name;
    switch (action.kind) {
      case "delete":
        return {
          title: g.deleteModalTitle,
          description: g.deleteModalDesc(name),
          confirmLabel: g.deleteModalConfirm,
        };
      case "request-delete":
        return {
          title: g.deleteRequestModalTitle,
          description: g.deleteRequestModalDesc(name),
          confirmLabel: g.deleteRequestModalConfirm,
        };
      case "disable":
        return {
          title: g.disableModalTitle,
          description: g.disableModalDesc(name),
          confirmLabel: g.disableModalConfirm,
        };
      case "enable":
        return {
          title: g.enableModalTitle,
          description: g.enableModalDesc(name),
          confirmLabel: g.enableModalConfirm,
        };
    }
  }

  const viewOptions: { value: ViewFilter; label: string }[] = [
    { value: "all", label: g.viewAll },
    { value: "mine", label: g.viewMine },
    ...(isGroupLeader ? [{ value: "leading" as const, label: g.viewLeading }] : []),
    { value: "requests", label: g.viewMyRequests },
  ];

  const reqStatusBadge = (status: GroupRequestDto["status"]) => {
    switch (status) {
      case "PENDING":
        return <Badge variant="outline">{g.reqStatusPending}</Badge>;
      case "APPROVED":
        return <Badge variant="secondary">{g.reqStatusApproved}</Badge>;
      case "REJECTED":
        return <Badge variant="destructive">{g.reqStatusRejected}</Badge>;
      default:
        return <Badge variant="outline">{g.reqStatusWithdrawn}</Badge>;
    }
  };

  // A removed group is a record only; an inactive one gives its leader no role (ADR-0047).
  const removed = detail?.group.status === "DELETED";
  const actsAsLeader =
    detail !== null && detail.group.isLeader && detail.group.status === "ACTIVE";
  const canManageSelected = detail !== null && !removed && (isGroupAdmin || actsAsLeader);
  const canOpenSkills =
    Boolean(onOpenSkill) && detail !== null && (canManageSkills || actsAsLeader);
  const canReadSelectedFlow =
    detail !== null && ((canReadGroupFlow ?? isGroupAdmin) || actsAsLeader);

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <ScreenHeader title={g.title} description={g.subtitle}>
        <HeaderSummaryPill
          testId="group-summary"
          items={[
            {
              label: lang === "ko" ? "총" : "Total",
              value: summary ? g.summaryTotal(summary.total) : "-",
            },
            {
              label: g.summaryActive,
              value: summary ? summary.active : "-",
            },
            {
              label: g.summaryInactive,
              value: summary ? summary.inactive : "-",
              tone: "muted",
            },
            ...(isGroupAdmin
              ? [
                  {
                    label: g.summaryDeleted,
                    value: summary ? (summary.deleted ?? 0) : "-",
                    tone: "muted" as const,
                  },
                ]
              : []),
          ]}
        />

        <Button
          variant="outline"
          onClick={() => openFormModal({ kind: isGroupAdmin ? "create" : "request" })}
        >
          <Plus data-icon="inline-start" aria-hidden="true" />
          <span>{isGroupAdmin ? g.createButton : g.requestCreateButton}</span>
        </Button>
      </ScreenHeader>

      {isGroupAdmin && summary && summary.leaderUnassigned > 0 && (
        <ConditionalStatusBanner
          testId="group-unassigned-banner"
          tone="warn"
          badge={g.unassignedBannerBadge(summary.leaderUnassigned)}
          message={g.unassignedBannerHelp}
        />
      )}

      <ListToolbar>
        <FilterMenu<ViewFilter>
          label={g.viewFilterLabel}
          menuLabel={g.viewFilterAria}
          value={view}
          options={viewOptions}
          onChange={(next) => {
            if (next === "requests") closeInspector();
            setView(next);
          }}
        />
        {view !== "requests" && isGroupAdmin && (
          <FilterMenu<StatusFilter>
            label={g.statusFilterLabel}
            menuLabel={g.statusFilterAria}
            value={statusFilter}
            options={[
              { value: "", label: g.statusAll },
              { value: "active", label: g.statusActive },
              { value: "disabled", label: g.statusDisabled },
              { value: "deleted", label: g.statusDeleted },
            ]}
            onChange={(next) => {
              closeInspector();
              setStatusFilter(next);
            }}
          />
        )}
        {view !== "requests" && isGroupAdmin && (
          <FilterMenu<LeaderFilter>
            label={g.leaderFilterLabel}
            menuLabel={g.leaderFilterAria}
            value={leaderFilter}
            options={[
              { value: "", label: g.leaderAll },
              { value: "true", label: g.leaderAssigned },
              { value: "false", label: g.leaderUnassigned },
            ]}
            onChange={setLeaderFilter}
          />
        )}
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          onSubmit={setQuery}
          placeholder={g.searchPlaceholder}
          ariaLabel={g.searchAria}
          lang={lang}
        />
      </ListToolbar>

      {view === "requests" ? (
        <div className="ledger-pane min-h-0 flex-1">
          <div className="ledger-scroll">
            <LedgerTable
              columns={[
                { label: g.colReqKind },
                { label: g.colReqTarget },
                { label: g.colReqStatus },
                { label: g.colReqDate },
                { label: g.colReqAction },
              ]}
              empty={requests.length === 0 && g.emptyRequests}
            >
              {requests.map((req) => (
                <LedgerRow key={req.id}>
                  <LedgerCell className="ledger-keep">
                    <Badge variant={req.kind === "DELETE" ? "destructive" : "secondary"}>
                      {req.kind === "DELETE" ? g.reqKindDelete : g.reqKindCreate}
                    </Badge>
                  </LedgerCell>
                  <LedgerCell>{req.requestedName}</LedgerCell>
                  <LedgerCell>{reqStatusBadge(req.status)}</LedgerCell>
                  <LedgerCell className="tabular-nums text-muted-foreground"><Timestamp value={req.createdAt} /></LedgerCell>
                  <LedgerCell>
                    {req.status === "PENDING" ? (
                      <BusyButton
                        busy={busyKey === `withdraw:${req.id}`}
                        busyText={t.common.processing}
                        disabled={busyKey !== null}
                        onClick={() => void withdrawRequest(req)}
                        variant="outline"
                        size="sm"
                      >
                        {g.withdrawRequest}
                      </BusyButton>
                    ) : (
                      <span className="text-sm text-muted-foreground">
                        {req.decisionReason || "-"}
                      </span>
                    )}
                  </LedgerCell>
                </LedgerRow>
              ))}
            </LedgerTable>
          </div>
          <Pager
            pager={pager}
            onPage={(index) => void loadList(index)}
            onRefresh={() => loadList(pager.page)}
            lang={lang}
          />
        </div>
      ) : (
        <ResizableSplit
          open={selectedId !== null}
          onClose={closeInspector}
          closeLabel={t.common.closeDetail}
          storageKey="console:inspector-width"
          {...WIDE_INSPECTOR_SIZE}
          ariaLabel={g.inspectorResizeLabel}
          resizeTitle={t.common.dragToResizeTitle}
          left={
            <div className="ledger-pane min-h-0 min-w-0">
              <div className="ledger-scroll">
                <LedgerTable
                  columns={[
                    { label: g.colName, className: "w-[30%]" },
                    { label: g.colLeader, className: "w-[26%]" },
                    { label: g.colMembers },
                    { label: g.colSkills },
                    { label: g.colCreatedAt },
                  ]}
                  empty={groups.length === 0 && g.empty}
                >
                  {groups.map((item) => {
                    const selected = selectedId === item.id;
                    return (
                      <LedgerRow
                        key={item.id}
                        selected={selected}
                        onSelect={() => selectGroup(item)}
                      >
                        <LedgerCell>
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <span>{item.name}</span>
                            {item.status === "DISABLED" && (
                              <Badge variant="outline">{g.statusDisabled}</Badge>
                            )}
                            {item.status === "DELETED" && (
                              <Badge variant="outline">{g.statusDeleted}</Badge>
                            )}
                            {item.isLeader && (
                              <Badge variant="outline">{g.leaderBadge}</Badge>
                            )}
                            {item.hasPendingDeletionRequest && (
                              <Badge variant="destructive">{g.deletionPendingBadge}</Badge>
                            )}
                          </span>
                        </LedgerCell>
                        <LedgerCell>
                          {item.leader ? (
                            <span>
                              {item.leader.name}{" "}
                              <span className="font-mono text-muted-foreground">
                                ({item.leader.loginId})
                              </span>
                            </span>
                          ) : (
                            <Badge variant="outline">{g.leaderUnassignedText}</Badge>
                          )}
                        </LedgerCell>
                        <LedgerCell className="tabular-nums">
                          {countLabel(item.memberCount, "명", "members", lang)}
                        </LedgerCell>
                        <LedgerCell className="tabular-nums">
                          {countLabel(item.skillCount, "개", "skills", lang)}
                        </LedgerCell>
                        <LedgerCell className="tabular-nums text-muted-foreground"><Timestamp value={item.createdAt} /></LedgerCell>
                      </LedgerRow>
                    );
                  })}
                </LedgerTable>
              </div>
              <Pager
                pager={pager}
                onPage={(index) => void loadList(index)}
                onRefresh={() =>
                  Promise.all([
                    loadList(pager.page),
                    detail ? loadDetail(detail.group.id, detail.group.name) : undefined,
                  ])
                }
                lang={lang}
              />
            </div>
          }
          right={
            !detail ? (
              <InspectorPane>
                <p className="text-sm text-muted-foreground">{t.common.processing}</p>
              </InspectorPane>
            ) : (
              <InspectorPane
                header={
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {detail.group.leader ? (
                        <Badge variant="secondary">{g.leaderAssignedBadge}</Badge>
                      ) : (
                        <Badge variant="outline">{g.leaderUnassignedBadge}</Badge>
                      )}
                      {detail.group.status === "DISABLED" && (
                        <Badge variant="outline">{g.statusDisabled}</Badge>
                      )}
                      {removed && <Badge variant="outline">{g.statusDeleted}</Badge>}
                      {detail.pendingDeletionRequest && (
                        <Badge variant="destructive">{g.deletionPendingBadge}</Badge>
                      )}
                    </div>
                    <h2 className="mt-1.5 break-words text-lg font-semibold tracking-tight">
                      {detail.group.name}
                    </h2>
                    <p className="mt-0.5 whitespace-pre-wrap break-words text-sm">
                      {detail.group.description || g.descriptionEmpty}
                    </p>
                  </div>
                }
                footer={
                  canManageSelected ? (
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        className="flex-1"
                        disabled={busyKey !== null}
                        onClick={() => openFormModal({ kind: "edit", group: detail.group })}
                      >
                        {g.editGroup}
                      </Button>
                      {isGroupAdmin && (
                        <Button
                          variant="outline"
                          className="flex-1"
                          disabled={busyKey !== null}
                          onClick={() => {
                            setConfirmError(null);
                            setConfirmAction({
                              kind: detail.group.status === "DISABLED" ? "enable" : "disable",
                              group: detail.group,
                            });
                          }}
                        >
                          {detail.group.status === "DISABLED" ? g.enableGroup : g.disableGroup}
                        </Button>
                      )}
                      {isGroupAdmin ? (
                        <Button
                          variant="destructive"
                          className="flex-1"
                          disabled={busyKey !== null}
                          onClick={() => {
                            setConfirmError(null);
                            setConfirmAction({ kind: "delete", group: detail.group });
                          }}
                        >
                          {g.deleteGroup}
                        </Button>
                      ) : (
                        <Button
                          variant="destructive"
                          className="flex-1"
                          disabled={busyKey !== null || Boolean(detail.pendingDeletionRequest)}
                          onClick={() => {
                            setConfirmError(null);
                            setConfirmAction({ kind: "request-delete", group: detail.group });
                          }}
                        >
                          {g.requestDeleteGroup}
                        </Button>
                      )}
                    </div>
                  ) : undefined
                }
              >
                <div className="space-y-4">
                  {detail.group.status !== "ACTIVE" && (
                    <Alert role="note">
                      <AlertDescription>{removed ? g.deletedNotice : g.disabledNotice}</AlertDescription>
                    </Alert>
                  )}
                  {/* Leader card */}
                  <section className="rounded-lg border p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-sm font-medium">
                        <Crown className="size-4 text-muted-foreground" strokeWidth={2.1} aria-hidden="true" />
                        <span>{g.leaderSectionTitle}</span>
                      </h3>
                      {canManageSelected && !editingLeader && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setLeaderCandidate(null);
                            setEditingLeader(true);
                          }}
                        >
                          {detail.group.leader ? g.changeLeader : g.assignLeader}
                        </Button>
                      )}
                    </div>
                    <div className="mt-2 text-sm">
                      {detail.group.leader ? (
                        <>
                          <span className="font-semibold">{detail.group.leader.name}</span>{" "}
                          <span className="font-mono text-muted-foreground">
                            ({detail.group.leader.loginId})
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">{g.leaderUnassignedText}</span>
                      )}
                    </div>
                    {!detail.group.leader && !editingLeader && (
                      <p className="mt-1.5 text-sm text-muted-foreground">
                        {g.leaderUnassignedHelp}
                      </p>
                    )}
                    {editingLeader && (
                      <div className="mt-2.5 space-y-2 border-t pt-2.5">
                        <CandidateSearchInput
                          api={api}
                          lang={lang}
                          groupId={detail.group.id}
                          label={g.leaderSearchLabel}
                          selected={leaderCandidate}
                          unavailable={(c) =>
                            c.id === detail.group.leader?.id ? g.leaderBadge : null
                          }
                          onSelect={setLeaderCandidate}
                        />
                        <p className="text-xs text-muted-foreground">{g.assignLeaderHelp}</p>
                        <div className="flex justify-end gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditingLeader(false);
                              setLeaderCandidate(null);
                            }}
                          >
                            {t.common.cancel}
                          </Button>
                          <BusyButton
                            disabled={!leaderCandidate || busyKey !== null}
                            busy={busyKey?.startsWith("leader:") ?? false}
                            busyText={t.common.processing}
                            onClick={() => leaderCandidate && void saveLeader(leaderCandidate.id)}
                            variant="default"
                            size="sm"
                          >
                            {g.save}
                          </BusyButton>
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Members section */}
                  <section className="space-y-2.5">
                    <h3 className="text-sm font-medium">
                      {g.membersSectionTitle(detail.members.length)}
                    </h3>
                    {canManageSelected && (
                      <div className="flex items-center gap-2">
                        <CandidateSearchInput
                          api={api}
                          lang={lang}
                          groupId={detail.group.id}
                          label={g.addMemberLabel}
                          selected={memberCandidate}
                          unavailable={(c) =>
                            detail.members.some((m) => m.userId === c.id)
                              ? t.delegates.alreadyAppointed
                              : null
                          }
                          onSelect={setMemberCandidate}
                        />
                        <BusyButton
                          disabled={!memberCandidate || busyKey !== null}
                          busy={busyKey === "add-member"}
                          busyText={t.common.processing}
                          onClick={() => void addMember()}
                          variant="outline"
                          className="shrink-0"
                        >
                          <UserPlus data-icon="inline-start" aria-hidden="true" />
                          <span>{g.addMemberButton}</span>
                        </BusyButton>
                      </div>
                    )}

                    {detail.members.length === 0 ? (
                      <p className="text-sm text-muted-foreground">{g.emptyMembers}</p>
                    ) : (
                      <ul className="divide-y rounded-lg border">
                        {detail.members.map((m) => (
                          <li
                            key={m.userId}
                            className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                          >
                            <div className="min-w-0">
                              {onOpenUser ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenUser(m.userId)}
                                  className="cursor-pointer truncate text-left hover:underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                                >
                                  <span className="font-medium">
                                    {m.name}
                                  </span>{" "}
                                  <span className="font-mono text-muted-foreground">
                                    ({m.loginId})
                                  </span>
                                </button>
                              ) : (
                                <>
                                  <span className="font-medium">
                                    {m.name}
                                  </span>{" "}
                                  <span className="font-mono text-muted-foreground">
                                    ({m.loginId})
                                  </span>
                                </>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {m.isLeader ? (
                                <Badge variant="secondary">{g.leaderBadge}</Badge>
                              ) : (
                                canManageSelected && (
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    disabled={busyKey !== null}
                                    aria-label={g.removeMemberAria(m.name, m.loginId)}
                                    title={g.removeMember}
                                    onClick={() => void removeMember(m.userId, m.loginId)}
                                    className="text-muted-foreground hover:text-destructive"
                                  >
                                    <Trash2 aria-hidden="true" />
                                  </Button>
                                )
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  {/* Deployed skills section */}
                  <section className="space-y-2 border-t pt-3">
                    <h3 className="text-sm font-medium">
                      {g.skillsSectionTitle(detail.skills.length)}
                    </h3>
                    {detail.skills.length === 0 ? (
                      <p className="text-sm text-muted-foreground">{g.emptySkills}</p>
                    ) : (
                      <ul className="divide-y rounded-lg border">
                        {detail.skills.map((skill) => (
                          <li
                            key={skill.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                          >
                            {canOpenSkills && onOpenSkill ? (
                              <button
                                type="button"
                                onClick={() => onOpenSkill(skill.id)}
                                title={skill.name}
                                className="min-w-0 flex-1 cursor-pointer truncate text-left font-mono hover:underline outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                              >
                                {skill.name}
                              </button>
                            ) : (
                              <span className="min-w-0 truncate font-mono">
                                {skill.name}
                              </span>
                            )}
                            <span className="shrink-0 font-mono text-xs text-muted-foreground">
                              {skill.latestVersionNumber ? `v${skill.latestVersionNumber}` : "-"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  {canReadSelectedFlow && (
                    <DecisionFlow
                      api={api}
                      targetType="group"
                      targetId={detail.group.id}
                      reloadKey={`${detail.group.version}|${detail.group.hasPendingDeletionRequest ? 1 : 0}`}
                      lang={lang}
                      onError={onError}
                    />
                  )}
                </div>
              </InspectorPane>
            )
          }
        />
      )}

      {formModal && (
        <ConsoleDialog
          title={
            formModal.kind === "create"
              ? g.createModalTitle
              : formModal.kind === "request"
                ? g.requestModalTitle
                : g.editModalTitle
          }
          busy={formBusy}
          lang={lang}
          initialFocus={formNameInput}
          onClose={() => setFormModal(null)}
          footer={
            <>
              <Button variant="outline" disabled={formBusy} onClick={() => setFormModal(null)}>
                {t.common.cancel}
              </Button>
              <BusyButton
                busy={formBusy}
                busyText={t.common.processing}
                disabled={
                  formBusy ||
                  !formName.trim() ||
                  (formModal.kind === "request" && !formReason.trim())
                }
                onClick={() => void submitFormModal()}
                variant="default"
              >
                {formModal.kind === "request" ? g.submitRequest : g.save}
              </BusyButton>
            </>
          }
        >
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="group-name-input">{g.nameLabel}</FieldLabel>
              <Input
                ref={formNameInput}
                id="group-name-input"
                type="text"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !isImeComposing(e)) void submitFormModal();
                }}
                placeholder={g.namePlaceholder}
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="group-desc-input">{g.descriptionLabel}</FieldLabel>
              <Textarea
                id="group-desc-input"
                rows={2}
                value={formDesc}
                onChange={(e) => setFormDesc(e.target.value)}
                placeholder={g.descriptionPlaceholder}
              />
            </Field>

            {formModal.kind === "create" && (
              <Field>
                <FieldTitle>{g.initialLeaderLabel}</FieldTitle>
                <CandidateSearchInput
                  api={api}
                  lang={lang}
                  label={g.initialLeaderLabel}
                  selected={formInitialLeader}
                  onSelect={setFormInitialLeader}
                />
                <FieldDescription>{g.initialLeaderOptionalHint}</FieldDescription>
              </Field>
            )}

            {formModal.kind === "request" && (
              <>
                <Field orientation="horizontal">
                  <Checkbox
                    id="group-request-leader"
                    checked={formRequestLeader}
                    onCheckedChange={setFormRequestLeader}
                  />
                  <FieldLabel htmlFor="group-request-leader">{g.requestLeaderLabel}</FieldLabel>
                </Field>
                <Field>
                  <FieldLabel htmlFor="group-reason-input">{g.reasonLabel}</FieldLabel>
                  <Textarea
                    id="group-reason-input"
                    rows={3}
                    value={formReason}
                    onChange={(e) => setFormReason(e.target.value)}
                    placeholder={g.reasonPlaceholder}
                  />
                </Field>
              </>
            )}
          </FieldGroup>

          {formError && (
            <Alert variant="destructive">
              <OctagonAlert aria-hidden="true" />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
        </ConsoleDialog>
      )}

      {confirmAction && (
        <ActionConfirmModal
          {...confirmCopy(confirmAction)}
          destructive={confirmAction.kind !== "enable"}
          requireReason
          requireReauth={confirmAction.kind === "delete"}
          submitting={confirmBusy}
          errorMessage={confirmError}
          lang={lang}
          onCancel={() => setConfirmAction(null)}
          onConfirm={handleConfirmDestructive}
        />
      )}
    </section>
  );
}
