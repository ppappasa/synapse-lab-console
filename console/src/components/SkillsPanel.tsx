import { useCallback, useEffect, useRef, useState } from "react";
import { Clock, Eye, OctagonAlert, Terminal } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type {
  AdminApiClient,
  AdminSkillDetailResponse,
  AdminSkillFileContentResponse,
  AdminSkillSummaryDto,
  AdminSkillVersionDto,
  AdminSkillCountsResponse,
  ApiSkillScope,
  GroupSummaryDto,
} from "../lib/api-client";
import { ApiClientError } from "../lib/api-client";
import { describeFailure, errorMessage, isConflict, type Failure } from "../lib/admin-errors";
import { formatDateTime } from "../lib/datetime";
import {
  getMessages,
  userStatusLabel,
  type ConsoleLanguage,
  type ConsoleMessages,
} from "../lib/i18n";
import { isImeComposing } from "../lib/ime";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { BusyButton } from "./BusyButton";
import { DecisionFlow } from "./DecisionFlow";
import { FilterMenu } from "./FilterMenu";
import { DETAIL_FACTS, LedgerCell, LedgerRow, LedgerTable, ScreenHeader } from "./ListScreen";
import { Pager, useCursorPager } from "./Pager";
import { ListToolbar, ToolbarSearch } from "./ToolbarSearch";
import { PlaintextViewer } from "./PlaintextViewer";
import { InspectorPane } from "./InspectorPane";
import { ResizableSplit, WIDE_INSPECTOR_SIZE } from "./ResizableSplit";
import { ConditionalStatusBanner, HeaderSummaryPill } from "./SummaryHeaderStrip";
import { SkillBundleIcon, SkillVersionStatusInline } from "./StatusIndicator";
import { Timestamp } from "./Timestamp";

export interface SkillsPanelProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  /** A skill to show on arrival, for links from other screens. */
  initialSkillId?: string;
  /** The skill on arrival may be outside what this account manages; the list alone is then shown. */
  initialOptional?: boolean;
  /** Opens a skill's text on the read side, which has its own rules on who may read (ADR-0061). */
  onRead?: (skillId: string) => void;
  restore?: SkillsPanelView;
  onView?: (view: SkillsPanelView) => void;
  /** True for `SYSTEM_ADMIN` / `SKILL_ADMIN`; false for group leaders (scope-only view). */
  canManageAll?: boolean;
  /** Groups led by the signed-in user, for leader-scoped deployment toggles. */
  leaderGroups?: readonly { id: string; name: string }[];
  onError: (failure: Failure) => void;
}

// Each action keeps the row version the admin was looking at when they chose it.
type SkillAction =
  | { kind: "block" | "unblock"; skill: AdminSkillSummaryDto; target: AdminSkillVersionDto }
  | { kind: "owner"; skill: AdminSkillSummaryDto; ownerLoginId: string }
  | { kind: "delete"; skill: AdminSkillSummaryDto }
  | { kind: "disable" | "enable"; skill: AdminSkillSummaryDto };

function modalCopy(action: SkillAction, t: ConsoleMessages) {
  const name = action.skill.name;
  switch (action.kind) {
    case "block":
      return {
        title: t.skills.modalBlockTitle,
        description: t.skills.modalBlockDesc(name, action.target.id),
        confirmLabel: t.skills.modalBlockConfirm,
      };
    case "unblock":
      return {
        title: t.skills.modalUnblockTitle,
        description: t.skills.modalUnblockDesc(name, action.target.id),
        confirmLabel: t.skills.modalUnblockConfirm,
      };
    case "owner":
      return {
        title: t.skills.modalOwnerTitle,
        description: t.skills.modalOwnerDesc(
          name,
          action.skill.ownerLoginId,
          action.ownerLoginId
        ),
        confirmLabel: t.skills.modalOwnerConfirm,
      };
    case "delete":
      return {
        title: t.skills.modalDeleteTitle,
        description: t.skills.modalDeleteDesc(name),
        confirmLabel: t.skills.modalDeleteConfirm,
      };
    case "disable":
      return {
        title: t.skills.modalDisableTitle,
        description: t.skills.modalDisableDesc(name),
        confirmLabel: t.skills.modalDisableConfirm,
      };
    case "enable":
      return {
        title: t.skills.modalEnableTitle,
        description: t.skills.modalEnableDesc(name),
        confirmLabel: t.skills.modalEnableConfirm,
      };
  }
}

function failedTitle(action: SkillAction, t: ConsoleMessages): string {
  const name = action.skill.name;
  switch (action.kind) {
    case "block":
      return t.skills.blockFailed(name, action.target.id);
    case "unblock":
      return t.skills.unblockFailed(name, action.target.id);
    case "owner":
      return t.skills.ownerFailed(name);
    case "delete":
      return t.skills.deleteFailed(name);
    case "disable":
      return t.skills.disableFailed(name);
    case "enable":
      return t.skills.enableFailed(name);
  }
}

/** The skill screen as it was left, to come back to with back and forward. */
export interface SkillsPanelView {
  search: string;
  filters: { q: string; status: string };
  page: number;
  selectedId: string | null;
}

export function SkillsPanel({
  api,
  lang = "ko",
  initialSkillId,
  initialOptional = false,
  onRead,
  restore,
  onView,
  canManageAll = true,
  leaderGroups = [],
  onError,
}: SkillsPanelProps) {
  // What the screen opened with; later changes of `restore` do not reset it.
  const [opened] = useState(() => restore);
  const [search, setSearch] = useState(opened?.search ?? "");
  const [filters, setFilters] = useState(opened?.filters ?? { q: "", status: "ACTIVE" });
  const [skills, setSkills] = useState<AdminSkillSummaryDto[]>([]);
  const pager = useCursorPager();
  const [counts, setCounts] = useState<AdminSkillCountsResponse | null>(null);
  // The chosen skill opens the detail at once; its content follows when it arrives.
  const [selectedId, setSelectedId] = useState<string | null>(opened?.selectedId ?? null);
  const [detail, setDetail] = useState<AdminSkillDetailResponse | null>(null);
  const [file, setFile] = useState<{ versionId: string; data: AdminSkillFileContentResponse } | null>(
    null
  );
  const [ownerInput, setOwnerInput] = useState("");
  const [action, setAction] = useState<SkillAction | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Scope editor state (global skill admin or group leader)
  const [editingScope, setEditingScope] = useState(false);
  const [scopeVisibility, setScopeVisibility] = useState<ApiSkillScope>("org");
  const [scopeGroupIds, setScopeGroupIds] = useState<Set<string>>(new Set());
  const [availableGroups, setAvailableGroups] = useState<GroupSummaryDto[]>([]);
  const [scopeBusy, setScopeBusy] = useState(false);
  const [scopeError, setScopeError] = useState<string | null>(null);
  // Late responses for a previous selection must not overwrite the current one.
  const listSeq = useRef(0);
  const detailSeq = useRef(0);
  const fileSeq = useRef(0);
  const t = getMessages(lang);

  /** Loads page `index`; a page emptied by changes steps back to the one before. */
  const loadList = useCallback(
    async function loadPage(index = 0): Promise<void> {
      const seq = ++listSeq.current;
      try {
        // The list and the summary hold skills that have had an approved version (ADR-0039), whatever the filters and page.
        const fetchPage = (cursor: string | undefined) =>
          api.listSkills({
            q: filters.q || undefined,
            status: filters.status || undefined,
            managed: true,
            cursor,
          });
        const cursor = await pager.cursorUpTo(index, fetchPage);
        const [res, summary] = await Promise.all([fetchPage(cursor), api.getSkillSummary()]);
        if (seq !== listSeq.current) return;
        setCounts(summary);
        if (!pager.loaded(index, res)) return loadPage(index - 1);
        setSkills(res.items);
      } catch (e) {
        if (seq === listSeq.current) onError(describeFailure(e, t.skills.listLoadFailed, lang));
      }
    },
    [api, filters, lang, onError, pager.cursorUpTo, pager.loaded, t.skills.listLoadFailed]
  );

  // The first load goes to the page the screen was left on; new filters start at the first.
  const firstLoad = useRef(loadList);
  useEffect(() => {
    void loadList(loadList === firstLoad.current ? (opened?.page ?? 0) : 0);
  }, [loadList]);

  useEffect(() => {
    if (opened?.selectedId && !initialSkillId) void loadDetail(opened.selectedId);
  }, []);

  useEffect(() => {
    onView?.({ search, filters, page: pager.page, selectedId });
  }, [search, filters, pager.page, selectedId]);

  useEffect(() => {
    if (initialSkillId) {
      setSelectedId(initialSkillId);
      void loadDetail(initialSkillId, initialOptional);
    }
    // Only the arrival matters; later reloads follow the selection on screen.
  }, [initialSkillId]);

  function closeFile() {
    fileSeq.current += 1;
    setFile(null);
  }

  async function loadDetail(skillId: string, optional = false) {
    const seq = ++detailSeq.current;
    try {
      const res = await api.getSkillDetail(skillId);
      if (seq === detailSeq.current) setDetail(res);
    } catch (e) {
      if (seq !== detailSeq.current) return;
      // Nothing to show, so the detail closes rather than wait on screen.
      setSelectedId(null);
      setDetail(null);
      if (optional && e instanceof ApiClientError && (e.status === 403 || e.status === 404)) return;
      onError(describeFailure(e, t.skills.detailLoadFailed, lang));
    }
  }

  function selectSkill(skillId: string) {
    closeFile();
    setSelectedId(skillId);
    setDetail(null);
    setOwnerInput("");
    setEditingScope(false);
    setScopeError(null);
    void loadDetail(skillId);
  }

  async function startScopeEdit() {
    if (!detail) return;
    setScopeError(null);
    const vis: ApiSkillScope = detail.skill.visibility === "groups" ? "groups" : "org";
    setScopeVisibility(vis);
    setScopeGroupIds(new Set((detail.skill.allowedGroups ?? []).map((g) => g.id)));
    setEditingScope(true);
    try {
      const res = await api.listGroups({ view: "all" });
      setAvailableGroups(res.items);
    } catch (e) {
      onError(describeFailure(e, t.skills.scopeGroupsLoadFailed, lang));
    }
  }

  async function saveGlobalScope() {
    if (!detail || scopeBusy) return;
    if (scopeVisibility === "groups" && scopeGroupIds.size === 0) {
      setScopeError(t.skills.scopeEmptyGroupsError);
      return;
    }
    setScopeBusy(true);
    setScopeError(null);
    try {
      const updated = await api.updateSkillScope(detail.skill.id, {
        version: detail.skill.version,
        visibility: scopeVisibility,
        ...(scopeVisibility === "groups" ? { groupIds: [...scopeGroupIds] } : {}),
      });
      setDetail(updated);
      setEditingScope(false);
      await loadList(pager.page);
    } catch (e) {
      if (isConflict(e)) {
        setEditingScope(false);
        onError(describeFailure(e, t.skills.scopeUpdateFailed(detail.skill.name), lang));
        await Promise.all([loadList(pager.page), loadDetail(detail.skill.id)]);
      } else {
        setScopeError(errorMessage(e, t.common.requestFailed, lang));
      }
    } finally {
      setScopeBusy(false);
    }
  }

  async function toggleLeaderGroupScope(groupId: string, include: boolean) {
    if (!detail || scopeBusy) return;
    setScopeBusy(true);
    setScopeError(null);
    try {
      const updated = await api.updateSkillScope(detail.skill.id, {
        version: detail.skill.version,
        ...(include ? { addGroupId: groupId } : { removeGroupId: groupId }),
      });
      setDetail(updated);
      await loadList(pager.page);
    } catch (e) {
      onError(describeFailure(e, t.skills.scopeUpdateFailed(detail.skill.name), lang));
      if (isConflict(e)) {
        await Promise.all([loadList(pager.page), loadDetail(detail.skill.id)]);
      }
    } finally {
      setScopeBusy(false);
    }
  }

  async function openFile(versionId: string, skillName: string, path: string) {
    if (!detail) return;
    const seq = ++fileSeq.current;
    setFile(null);
    try {
      const data = await api.viewSkillFile(detail.skill.id, versionId, skillName, path);
      if (seq === fileSeq.current) setFile({ versionId, data });
    } catch (e) {
      if (seq === fileSeq.current) onError(describeFailure(e, t.skills.fileLoadFailed, lang));
    }
  }

  function choose(next: SkillAction) {
    setModalError(null);
    setAction(next);
  }

  function requestOwnerChange() {
    const ownerLoginId = ownerInput.trim();
    if (!detail || !ownerLoginId || busy) return;
    choose({ kind: "owner", skill: detail.skill, ownerLoginId });
  }

  /** Runs the mutation and shows what the server returned. */
  async function perform(current: SkillAction, reason: string, reauthPassword: string) {
    const { id } = current.skill;
    switch (current.kind) {
      case "block":
      case "unblock":
        setDetail(
          await api.setSkillVersionBlocked(
            id,
            current.target.id,
            current.kind === "block",
            current.target.version,
            reason
          )
        );
        return;
      case "owner":
        setDetail(await api.changeSkillOwner(id, current.skill.version, current.ownerLoginId));
        setOwnerInput("");
        return;
      case "disable":
      case "enable":
        await api.setSkillDisabled(
          id,
          current.kind === "disable",
          current.skill.version,
          reason
        );
        await loadDetail(id);
        return;
      case "delete":
        await api.reauth(reauthPassword);
        await api.deleteSkill(id, current.skill.version, reason);
        closeFile();
        detailSeq.current += 1;
        setSelectedId(null);
        setDetail(null);
        return;
    }
  }

  async function handleConfirm(payload: { reason: string; reauthPassword: string }) {
    if (!action) return;
    setBusy(true);
    setModalError(null);
    try {
      await perform(action, payload.reason, payload.reauthPassword);
      setAction(null);
      await loadList(pager.page);
    } catch (e) {
      if (isConflict(e)) {
        setAction(null);
        onError(describeFailure(e, failedTitle(action, t), lang));
        await Promise.all([loadList(pager.page), loadDetail(action.skill.id)]);
      } else {
        setModalError(errorMessage(e, t.common.requestFailed, lang));
      }
    } finally {
      setBusy(false);
    }
  }

  // A skill that was not removed; an inactive one can still be managed, but takes no approvals.
  const live = detail !== null && detail.skill.status !== "DELETED";
  const disabled = detail?.skill.status === "DISABLED";
  const totalSkillCount = counts ? counts.total + (counts.deleted ?? 0) : undefined;
  const activeSkillCount = counts ? Math.max(0, counts.total - (counts.disabled ?? 0)) : undefined;

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <ScreenHeader title={t.skills.title} description={canManageAll ? t.skills.subtitle : t.skills.subtitleLeader}>
        <HeaderSummaryPill
          testId="skill-summary"
          items={[
            {
              label: t.skills.summaryTotalLabel,
              value: totalSkillCount !== undefined ? t.skills.summaryTotalCount(totalSkillCount) : "-",
            },
            {
              label: t.skills.summaryActive,
              value: activeSkillCount !== undefined ? activeSkillCount : "-",
            },
            {
              label: t.skills.summaryInactive,
              value: counts ? (counts.disabled ?? 0) : "-",
              tone: "muted",
            },
            {
              label: t.skills.summaryDeleted,
              value: counts ? (counts.deleted ?? 0) : "-",
              tone: counts && (counts.deleted ?? 0) > 0 ? "danger" : "muted",
            },
          ]}
        />
      </ScreenHeader>

      {counts && counts.blockedVersions > 0 && (
        <ConditionalStatusBanner
          testId="skill-blocked-banner"
          tone="danger"
          badge={t.skills.blockedBannerBadge(counts.blockedVersions)}
          message={t.skills.blockedBannerHelp}
        />
      )}

      <ListToolbar>
        <FilterMenu
          label={t.skills.statusFilterLabel}
          menuLabel={t.skills.statusFilterAria}
          value={filters.status}
          options={[
            { value: "ACTIVE", label: t.skills.filterActive },
            { value: "DISABLED", label: t.skills.filterDisabled },
            { value: "DELETED", label: t.skills.filterDeleted },
            { value: "", label: t.skills.filterAll },
          ]}
          onChange={(status) => setFilters((f) => ({ ...f, status }))}
        />
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          onSubmit={(q) => setFilters((f) => ({ ...f, q }))}
          placeholder={t.skills.searchPlaceholder}
          ariaLabel={t.skills.searchAria}
          lang={lang}
        />
      </ListToolbar>

      <ResizableSplit
        open={selectedId !== null}
        onClose={() => {
          detailSeq.current += 1;
          closeFile();
          setSelectedId(null);
          setDetail(null);
          setOwnerInput("");
        }}
        closeLabel={t.common.closeDetail}
        storageKey="console:skills-inspector-width"
        {...WIDE_INSPECTOR_SIZE}
        ariaLabel={t.skills.inspectorResizeLabel}
        resizeTitle={t.common.dragToResizeTitle}
        left={
          <div className="ledger-pane min-h-0 min-w-0">
            <div className="ledger-scroll">
              <LedgerTable
                columns={[
                  { label: t.skills.colName, className: "w-[36%]" },
                  { label: t.skills.colOwner, className: "w-[30%]" },
                  { label: t.skills.colVersion, className: "w-[34%]" },
                ]}
                empty={skills.length === 0 && t.skills.empty}
              >
                  {skills.map((s) => {
                    const selected = selectedId === s.id;
                    return (
                      <LedgerRow
                        key={s.id}
                        selected={selected}
                        onSelect={() => selectSkill(s.id)}
                      >
                        <LedgerCell>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                selectSkill(s.id);
                              }}
                              title={s.name}
                              className="min-w-0 cursor-pointer truncate text-left font-mono text-sm font-medium"
                            >
                              {s.name}
                            </button>
                            {s.status === "DELETED" && (
                              <Badge variant="outline">{t.skills.deletedBadge}</Badge>
                            )}
                            {s.status === "DISABLED" && (
                              <Badge variant="outline">{t.skills.disabledBadge}</Badge>
                            )}
                            {s.status === "ACTIVE" && s.approvedVersionCount === 0 && (
                              <Badge variant="outline">{t.skills.unapprovedChip}</Badge>
                            )}
                            {s.visibility === "groups" && (
                              <Badge variant="outline">
                                {s.allowedGroups && s.allowedGroups.length > 0
                                  ? s.allowedGroups.map((g) => g.name).join(", ")
                                  : t.skills.scopeNoneDeployed}
                              </Badge>
                            )}
                          </div>
                        </LedgerCell>
                        <LedgerCell>
                          {/* `이름 (아이디)`; the login ID alone when there is no name. */}
                          {s.ownerName ? (
                            <>
                              <span>{s.ownerName}</span>{" "}
                              <span className="font-mono text-muted-foreground">({s.ownerLoginId})</span>
                            </>
                          ) : (
                            <span className="font-mono">{s.ownerLoginId}</span>
                          )}
                        </LedgerCell>
                        <LedgerCell className="tabular-nums">
                          <span className="inline-flex items-center gap-2">
                            <span>{s.versionCount}</span>
                            {s.blockedVersionCount > 0 && (
                              <Badge variant="outline" className="ledger-badge">
                                <OctagonAlert className="h-3 w-3" strokeWidth={2.1} aria-hidden="true" />
                                <span>{t.skills.blockedBadge(s.blockedVersionCount)}</span>
                              </Badge>
                            )}
                            {s.pendingVersionCount > 0 && (
                              <Badge
                                variant="outline" className="ledger-badge"
                                title={t.skills.pendingChipTip(s.pendingVersionCount)}
                              >
                                <Clock className="h-3 w-3" strokeWidth={2.1} aria-hidden="true" />
                                <span>{t.skills.pendingChip(s.pendingVersionCount)}</span>
                              </Badge>
                            )}
                          </span>
                        </LedgerCell>
                      </LedgerRow>
                    );
                  })}
              </LedgerTable>
            </div>
            <Pager
              pager={pager}
              onPage={(index) => void loadList(index)}
              onRefresh={() =>
                Promise.all([loadList(pager.page), detail ? loadDetail(detail.skill.id) : undefined])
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
                <div className="flex items-center gap-2">
                  <SkillBundleIcon
                    status={detail.skill.status}
                    blockedVersionCount={detail.skill.blockedVersionCount}
                  />
                  <h2 className="min-w-0 flex-1 break-all font-mono text-lg font-semibold tracking-tight">
                    {detail.skill.name}
                  </h2>
                  {live && onRead && (
                    <Button variant="outline" size="sm" onClick={() => onRead(detail.skill.id)}>
                      {t.skills.readText}
                    </Button>
                  )}
                </div>
              }
              footer={
                live && canManageAll && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      type="text"
                      aria-label={t.skills.newOwnerAria}
                      placeholder={t.skills.newOwnerPlaceholder}
                      value={ownerInput}
                      onChange={(e) => setOwnerInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !isImeComposing(e)) requestOwnerChange();
                      }}
                      className="w-auto min-w-[140px] flex-1"
                    />
                    <Button
                      variant="outline"
                      disabled={!ownerInput.trim() || busy}
                      onClick={requestOwnerChange}
                    >
                      {t.skills.changeOwner}
                    </Button>
                    <Button
                      variant={disabled ? "outline" : "destructive"}
                      disabled={busy}
                      onClick={() =>
                        choose({ kind: disabled ? "enable" : "disable", skill: detail.skill })
                      }
                    >
                      {disabled ? t.skills.enableSkill : t.skills.disableSkill}
                    </Button>
                    <Button
                      variant="destructive"
                      disabled={busy}
                      onClick={() => choose({ kind: "delete", skill: detail.skill })}
                    >
                      {t.skills.deleteSkill}
                    </Button>
                  </div>
                )
              }
            >
              <div className="space-y-4">
                <div className="rounded-lg border p-4">
                  <dl className={DETAIL_FACTS}>
                    <dt className="text-muted-foreground">{t.skills.packageIdLabel}</dt>
                    <dd className="break-all font-mono">
                      {detail.skill.id}
                    </dd>
                    <dt className="text-muted-foreground">{t.skills.ownerLabel}</dt>
                    <dd className="break-all">
                      {detail.skill.ownerName || "-"}{" "}
                      <span className="font-mono text-muted-foreground">
                        ({detail.skill.ownerLoginId})
                      </span>
                    </dd>
                    <dt className="text-muted-foreground">{t.skills.policyLabel}</dt>
                    <dd>
                      {t.skills.policyValue(detail.skill.contributionPolicy)}
                    </dd>
                    <dt className="text-muted-foreground">{t.skills.statsLabel}</dt>
                    <dd className="tabular-nums">
                      {t.skills.statsValue(
                        detail.skill.stats.downloadCount,
                        detail.skill.stats.installerCount,
                        detail.skill.stats.recentInstallerCount,
                        detail.skill.stats.popularityRank
                      )}
                    </dd>
                    <dt className="text-muted-foreground">{t.skills.scopeLabel}</dt>
                    <dd>
                      {detail.skill.visibility === "groups" ? (
                        detail.skill.allowedGroups && detail.skill.allowedGroups.length > 0 ? (
                          <span className="inline-flex flex-wrap gap-1">
                            {detail.skill.allowedGroups.map((g) => (
                              <Badge key={g.id} variant="outline">
                                {g.name}
                              </Badge>
                            ))}
                          </span>
                        ) : (
                          <Badge variant="outline">{t.skills.scopeNoneDeployed}</Badge>
                        )
                      ) : (
                        <Badge variant="secondary">{t.skills.scopeOrg}</Badge>
                      )}
                    </dd>
                  </dl>

                  {live && canManageAll && !editingScope && (
                    <div className="mt-3 border-t pt-2.5">
                      <Button
                        variant="outline"
                        disabled={busy || scopeBusy}
                        onClick={() => void startScopeEdit()}
                      >
                        {t.skills.scopeEdit}
                      </Button>
                    </div>
                  )}

                  {live && canManageAll && editingScope && (
                    <div className="mt-3 space-y-2.5 border-t pt-3 text-sm">
                      <RadioGroup
                        aria-label={t.skills.scopeLabel}
                        value={scopeVisibility}
                        onValueChange={(next) => {
                          setScopeVisibility(next as ApiSkillScope);
                          setScopeError(null);
                        }}
                        className="flex gap-4"
                      >
                        <label className="flex items-center gap-2">
                          <RadioGroupItem value="org" />
                          <span>{t.skills.scopeOrg}</span>
                        </label>
                        <label className="flex items-center gap-2">
                          <RadioGroupItem value="groups" />
                          <span>{t.skills.scopeGroups}</span>
                        </label>
                      </RadioGroup>
                      {scopeVisibility === "groups" && (
                        <div className="flex max-h-40 flex-col gap-2 overflow-y-auto rounded-lg border p-2.5">
                          {availableGroups.map((grp) => (
                            <label key={grp.id} className="flex items-center gap-2">
                              <Checkbox
                                checked={scopeGroupIds.has(grp.id)}
                                onCheckedChange={(on) => {
                                  const next = new Set(scopeGroupIds);
                                  if (on) next.add(grp.id);
                                  else next.delete(grp.id);
                                  setScopeGroupIds(next);
                                  setScopeError(null);
                                }}
                              />
                              <span>{grp.name}</span>
                            </label>
                          ))}
                        </div>
                      )}
                      {scopeError && (
                        <p role="alert" className="text-sm text-destructive">
                          {scopeError}
                        </p>
                      )}
                      <div className="flex justify-end gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={scopeBusy}
                          onClick={() => setEditingScope(false)}
                        >
                          {t.skills.scopeCancel}
                        </Button>
                        <BusyButton
                          busy={scopeBusy}
                          busyText={t.common.processing}
                          disabled={scopeBusy}
                          onClick={() => void saveGlobalScope()}
                          variant="default"
                          size="sm"
                        >
                          {t.skills.scopeSave}
                        </BusyButton>
                      </div>
                    </div>
                  )}

                  {live && !canManageAll && detail.skill.visibility === "groups" && leaderGroups.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5 border-t pt-2.5">
                      {leaderGroups.map((lg) => {
                        const included = (detail.skill.allowedGroups ?? []).some(
                          (ag) => ag.id === lg.id
                        );
                        return (
                          <BusyButton
                            key={lg.id}
                            busy={scopeBusy}
                            busyText={t.common.processing}
                            disabled={scopeBusy}
                            onClick={() => void toggleLeaderGroupScope(lg.id, !included)}
                            variant={included ? "destructive" : "outline"}
                            size="sm"
                          >
                            {included
                              ? t.skills.scopeLeaderExclude(lg.name)
                              : t.skills.scopeLeaderInclude(lg.name)}
                          </BusyButton>
                        );
                      })}
                    </div>
                  )}

                  {detail.skill.ownerStatus !== "ACTIVE" && (
                    <Alert variant="destructive" role="note" className="mt-3">
                      <OctagonAlert aria-hidden="true" />
                      <AlertDescription>
                      {t.skills.ownerInactiveWarning(
                        userStatusLabel(detail.skill.ownerStatus, false, lang)
                      )}
                      </AlertDescription>
                    </Alert>
                  )}

                  {disabled && (
                    <Alert role="note" className="mt-3">
                      <AlertDescription>{t.skills.disabledNotice}</AlertDescription>
                    </Alert>
                  )}

                  {!live && (
                    <p className="mt-3 text-sm text-muted-foreground">
                      {t.skills.deletedSkillNotice(formatDateTime(detail.skill.deletedAt, ""))}
                    </p>
                  )}
                </div>

                {detail.versions.map((v) => (
                  <article
                    key={v.id}
                    aria-label={t.skills.versionAria(v.id)}
                    className="rounded-lg border p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="break-all font-mono text-sm font-semibold">
                            {v.versionNumber ? `${t.skills.versionNumber(v.versionNumber)} · ` : ""}
                            {v.id}
                          </h3>
                          <SkillVersionStatusInline status={v.status} lang={lang} badge />
                          {v.isContribution && (
                            <Badge variant="outline">{t.skills.contributionBadge}</Badge>
                          )}
                        </div>
                        <p className="tabular-nums mt-0.5 text-sm text-muted-foreground">
                          <Timestamp value={v.createdAt} />
                          {v.publishedByLoginId && (
                            <span> · {t.skills.versionPublisher(v.publishedByLoginId)}</span>
                          )}
                        </p>
                      </div>
                      {live && canManageAll && (v.status === "ACTIVE" || v.status === "BLOCKED") && (
                        <Button
                          variant={v.status === "BLOCKED" ? "outline" : "destructive"}
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            choose({
                              kind: v.status === "BLOCKED" ? "unblock" : "block",
                              skill: detail.skill,
                              target: v,
                            })
                          }
                        >
                          {v.status === "BLOCKED"
                            ? t.skills.unblockVersion
                            : t.skills.blockVersion}
                        </Button>
                      )}
                    </div>

                    {live && v.status === "PENDING" && (
                      <p className="mt-2 text-sm text-muted-foreground">
                        {t.skills.pendingNotice}
                      </p>
                    )}

                    {v.autoRejection && (
                      <Alert variant="destructive" role="note" className="mt-2.5">
                        <AlertTitle>
                          {t.skills.autoRejectionTitle(
                            v.autoRejection.rulesVersion,
                            v.autoRejection.totalFindings
                          )}
                        </AlertTitle>
                        <AlertDescription>
                        <ul className="mt-1 space-y-0.5">
                          {v.autoRejection.findings.map((f) => (
                            <li key={`${f.path}:${f.line}:${f.ruleId}`} className="break-all">
                              {f.ruleName} · <span className="font-mono">{f.path}:{f.line}</span>
                            </li>
                          ))}
                        </ul>
                        {v.autoRejection.totalFindings > v.autoRejection.findings.length && (
                          <p className="mt-1">
                            {t.skills.autoRejectionMore(
                              v.autoRejection.totalFindings - v.autoRejection.findings.length
                            )}
                          </p>
                        )}
                        </AlertDescription>
                      </Alert>
                    )}

                    {v.rejectionReason && !v.autoRejection && (
                      <Alert variant="destructive" role="note" className="mt-2.5">
                        <AlertDescription className="whitespace-pre-wrap break-words">
                          {t.skills.rejectionReasonPrefix(v.rejectionReason)}
                        </AlertDescription>
                      </Alert>
                    )}

                    {v.blockReason && (
                      <Alert variant="destructive" role="note" className="mt-2.5">
                        <AlertDescription className="whitespace-pre-wrap break-words">
                          {t.skills.blockReasonPrefix(v.blockReason)}
                        </AlertDescription>
                      </Alert>
                    )}

                    <p className="mt-2 whitespace-pre-wrap text-sm">
                      {v.description}
                    </p>
                    {v.releaseNotes && (
                      <p className="mt-1 whitespace-pre-wrap text-sm">
                        {v.releaseNotes}
                      </p>
                    )}

                    {v.skills.map((bundled) => (
                      <div
                        key={bundled.name}
                        className="mt-3 border-t pt-2.5"
                      >
                        <h4 className="font-mono text-sm font-semibold">
                          {bundled.name}
                        </h4>
                        <p className="mt-0.5 whitespace-pre-wrap text-sm text-muted-foreground">
                          {bundled.description}
                        </p>
                        <ul className="mt-2 divide-y rounded-md border px-2.5">
                          {bundled.files.map((f) => (
                            <li key={f.path} className="flex items-center gap-2 py-1.5 text-sm">
                              <span className="min-w-0 flex-1 break-all font-mono">
                                {f.path}
                              </span>
                              {f.executable && (
                                <Badge variant="outline">
                                  <Terminal className="h-3 w-3" strokeWidth={2.1} aria-hidden="true" />
                                  <span>{t.skills.executableBadge}</span>
                                </Badge>
                              )}
                              {f.classification === "binary" && (
                                <Badge variant="outline">{t.skills.binaryBadge}</Badge>
                              )}
                              <span className="tabular-nums text-xs text-muted-foreground">
                                {f.size} B
                              </span>
                              {live && (
                                <Button
                                  variant="outline"
                                  size="xs"
                                  onClick={() => void openFile(v.id, bundled.name, f.path)}
                                  aria-label={t.skills.viewFileAria(bundled.name, f.path)}
                                >
                                  <Eye data-icon="inline-start" aria-hidden="true" />
                                  <span>{t.skills.viewFile}</span>
                                </Button>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}

                    {file?.versionId === v.id && (
                      <PlaintextViewer file={file.data} lang={lang} onClose={closeFile} />
                    )}
                  </article>
                ))}

                <DecisionFlow
                  api={api}
                  targetType="skill"
                  targetId={detail.skill.id}
                  // A decision changes a version's status or deletes the skill.
                  reloadKey={`${detail.skill.deletedAt ?? ""}|${detail.versions
                    .map((v) => `${v.id}:${v.status}`)
                    .join(",")}`}
                  lang={lang}
                  onError={onError}
                />
              </div>
            </InspectorPane>
          )
        }
      />

      {action && (
        <ActionConfirmModal
          {...modalCopy(action, t)}
          destructive={
            action.kind !== "unblock" && action.kind !== "owner" && action.kind !== "enable"
          }
          requireReason={action.kind !== "unblock" && action.kind !== "owner"}
          requireReauth={action.kind === "delete"}
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setAction(null)}
          onConfirm={handleConfirm}
        />
      )}
    </section>
  );
}
