import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import {
  type AdminApiClient,
  type GroupCandidateDto,
  type GroupRequestDto,
} from "../lib/api-client";
import { describeFailure, errorMessage, isStaleRequest, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { BusyButton } from "./BusyButton";
import { CandidateSearchInput } from "./CandidateSearchInput";
import { Fact, PersonName, ReviewPane, WRITTEN } from "./ReviewPane";
import { Timestamp } from "./Timestamp";
import { Alert, AlertDescription } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button, buttonVariants } from "./ui/button";
import { Field, FieldDescription, FieldLegend, FieldSet } from "./ui/field";

export interface GroupRequestDetailProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  item: GroupRequestDto;
  /** The server confirmed a decision: the list moves on to the next request. */
  onDecided: () => Promise<void> | void;
  /** Found decided or changed elsewhere, and already reported: the list closes it and reloads. */
  onStale: () => Promise<void> | void;
  onError: (failure: Failure) => void;
}

/** The review of pending `GROUP_CREATE` and `GROUP_DELETE` requests in `계정·그룹 결재`. */
export function GroupRequestDetail({
  api,
  lang = "ko",
  item,
  onDecided,
  onStale,
  onError,
}: GroupRequestDetailProps) {
  const t = getMessages(lang);
  const isDelete = item.kind === "DELETE";
  const requesterActive = item.requesterStatus === "ACTIVE";
  const initialLeader: GroupCandidateDto | null =
    !isDelete && item.requestLeader && requesterActive && item.requesterLoginId
      ? {
          id: item.requesterId,
          loginId: item.requesterLoginId,
          name: item.requesterName ?? item.requesterLoginId,
        }
      : null;

  const [assignedLeader, setAssignedLeader] = useState<GroupCandidateDto | null>(initialLeader);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<"approve-delete" | "reject" | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  async function approveCreate() {
    if (busy) return;
    setBusy(true);
    try {
      await api.approveGroupRequest(item.id, {
        version: item.version,
        leaderUserId: assignedLeader?.id ?? null,
      });
      await onDecided();
    } catch (e) {
      onError(describeFailure(e, t.pending.groupApproveFailed(item.requestedName), lang));
      if (isStaleRequest(e)) await onStale();
    } finally {
      setBusy(false);
    }
  }

  async function confirmModal(payload: { reason: string; reauthPassword: string }) {
    if (!modal || busy) return;
    setBusy(true);
    setModalError(null);
    try {
      if (modal === "approve-delete") {
        await api.reauth(payload.reauthPassword);
        await api.approveGroupRequest(item.id, {
          version: item.version,
        });
      } else {
        await api.rejectGroupRequest(item.id, {
          version: item.version,
          reason: payload.reason,
        });
      }
      setModal(null);
      await onDecided();
    } catch (e) {
      if (isStaleRequest(e)) {
        setModal(null);
        onError(
          describeFailure(
            e,
            modal === "approve-delete"
              ? t.pending.groupApproveFailed(item.requestedName)
              : t.pending.groupRejectFailed(item.requestedName),
            lang
          )
        );
        await onStale();
      } else {
        setModalError(errorMessage(e, t.common.requestFailed, lang));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ReviewPane
        badges={
          <Badge variant={isDelete ? "danger" : "ok"}>
            {isDelete ? t.pending.kindGroupDelete : t.pending.kindGroupCreate}
          </Badge>
        }
        title={item.requestedName}
        alerts={
          <>
            {isDelete && (
              <Alert variant="warning" icon={<TriangleAlert aria-hidden="true" />}>
                <AlertDescription>{t.pending.groupDeleteWarning}</AlertDescription>
              </Alert>
            )}
            {!isDelete && item.requestLeader && !requesterActive && (
              <Alert variant="warning" icon={<TriangleAlert aria-hidden="true" />}>
                <AlertDescription>{t.pending.groupRequesterInactiveNote}</AlertDescription>
              </Alert>
            )}
          </>
        }
        facts={
          <>
            <Fact label={t.pending.requestedAt} className="tabular-nums">
              <Timestamp value={item.createdAt} />
            </Fact>
            <Fact label={t.pending.groupRequesterLabel}>
              <PersonName name={item.requesterName} loginId={item.requesterLoginId} />
            </Fact>
            {isDelete ? (
              <>
                <Fact label={t.pending.groupCurrentLeaderLabel}>
                  {item.currentLeader ? (
                    <PersonName name={item.currentLeader.name} loginId={item.currentLeader.loginId} />
                  ) : (
                    t.groups.leaderUnassignedText
                  )}
                </Fact>
                <Fact label={t.pending.groupImpactLabel} className="tabular-nums">
                  {t.pending.groupImpactSummary(
                    item.memberCount ?? 0,
                    item.skillCount ?? 0,
                    item.pendingSignupCount ?? 0
                  )}
                </Fact>
              </>
            ) : (
              <>
                <Fact label={t.pending.groupLeaderWantedLabel} wide>
                  {item.requestLeader
                    ? t.pending.groupLeaderWantedYes
                    : t.pending.groupLeaderWantedNo}
                </Fact>
                <Fact label={t.pending.groupDescriptionLabel} wide className={WRITTEN}>
                  {item.requestedDescription || "-"}
                </Fact>
              </>
            )}
            <Fact label={t.pending.groupReasonLabel} wide className={WRITTEN}>
              {item.reason}
            </Fact>
          </>
        }
        actions={
          <>
            {isDelete ? (
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() => {
                  setModalError(null);
                  setModal("approve-delete");
                }}
              >
                {t.pending.groupApproveDelete}
              </Button>
            ) : (
              <BusyButton
                disabled={busy}
                busy={busy && modal === null}
                busyText={t.common.processing}
                onClick={() => void approveCreate()}
                className={buttonVariants({ variant: "confirm" })}
              >
                {t.pending.groupApproveCreate}
              </BusyButton>
            )}
            <Button
              variant="destructiveOutline"
              disabled={busy}
              onClick={() => {
                setModalError(null);
                setModal("reject");
              }}
            >
              {t.pending.rejectReasonBtn}
            </Button>
          </>
        }
      >
        {!isDelete && (
          <FieldSet>
            <FieldLegend>{t.pending.groupLeaderAssignLabel}</FieldLegend>
            <Field>
              <CandidateSearchInput
                api={api}
                lang={lang}
                label={t.pending.groupLeaderAssignLabel}
                placeholder={t.pending.groupLeaderUnassigned}
                selected={assignedLeader}
                onSelect={setAssignedLeader}
              />
            </Field>
            <FieldDescription>{t.groups.initialLeaderOptionalHint}</FieldDescription>
          </FieldSet>
        )}
      </ReviewPane>

      {modal && (
        <ActionConfirmModal
          title={
            modal === "approve-delete"
              ? t.pending.groupApproveDeleteTitle
              : t.pending.groupRejectTitle
          }
          description={
            modal === "approve-delete"
              ? t.pending.groupApproveDeleteDesc(item.requestedName)
              : t.pending.groupRejectDesc(item.requestedName)
          }
          confirmLabel={
            modal === "approve-delete"
              ? t.pending.groupApproveDeleteConfirm
              : t.pending.groupRejectConfirm
          }
          destructive
          requireReason={modal === "reject"}
          requireReauth={modal === "approve-delete"}
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setModal(null)}
          onConfirm={confirmModal}
        />
      )}
    </>
  );
}
