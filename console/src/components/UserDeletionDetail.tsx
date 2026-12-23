import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import {
  ApiClientError,
  type AdminApiClient,
  type AdminUserDeletionRequestDto,
  type AdminUserListItemDto,
} from "../lib/api-client";
import {
  errorMessage,
  explainFailure,
  type Failure,
} from "../lib/admin-errors";
import {
  getMessages,
  roleLabel,
  userStatusLabel,
  type ConsoleLanguage,
} from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { FilterMenu } from "./FilterMenu";
import { Fact, ReviewPane, WRITTEN } from "./ReviewPane";
import { Timestamp } from "./Timestamp";
import { Alert, AlertDescription } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { UserSearchInput } from "./UserSearchInput";

type Disposition = "dispose" | "transfer";

/** The row on screen is stale: somebody decided, withdrew, or deleted the account. */
function isStale(error: unknown): error is ApiClientError {
  return (
    error instanceof ApiClientError &&
    (error.status === 404 ||
      (error.status === 409 &&
        (error.body.code === "deletion_request_closed" || error.body.code === "version_conflict")))
  );
}

function ownsContent(item: AdminUserDeletionRequestDto): boolean {
  return item.ownedSkillCount > 0 || item.ownedArtifactCount > 0;
}

export interface UserDeletionDetailProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  item: AdminUserDeletionRequestDto;
  /** The server confirmed a decision: the list moves on to the next request. */
  onDecided: () => Promise<void> | void;
  /** Found decided or changed elsewhere, and already reported: the list closes it and reloads. */
  onStale: () => Promise<void> | void;
  onError: (failure: Failure) => void;
}

/**
 * The detail of one account deletion request with its approve dialog (owned content handled
 * there) and reject dialog (ADR-0027).
 */
export function UserDeletionDetail({
  api,
  lang = "ko",
  item,
  onDecided,
  onStale,
  onError,
}: UserDeletionDetailProps) {
  const [approving, setApproving] = useState<AdminUserDeletionRequestDto | null>(null);
  const [rejecting, setRejecting] = useState<AdminUserDeletionRequestDto | null>(null);
  const [disposition, setDisposition] = useState<Disposition>("dispose");
  const [transferTo, setTransferTo] = useState<AdminUserListItemDto | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const t = getMessages(lang);
  const p = t.pending;

  function openApprove(item: AdminUserDeletionRequestDto) {
    setModalError(null);
    setDisposition("dispose");
    setTransferTo(null);
    setApproving(item);
  }

  async function finish() {
    setApproving(null);
    setRejecting(null);
    await onDecided();
  }

  async function recoverFromStale(title: string) {
    setApproving(null);
    setRejecting(null);
    onError(explainFailure(title, p.deletionAlreadyDecided));
    await onStale();
  }

  async function confirmApprove(payload: { reauthPassword: string }) {
    if (!approving) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.reauth(payload.reauthPassword);
      const transfer = ownsContent(approving) && disposition === "transfer";
      await api.approveUserDeletion(approving.userId, approving.id, {
        version: approving.version,
        assetDisposition: transfer ? "transfer" : "dispose",
        transferToUserId: transfer ? transferTo?.id : undefined,
      });
      await finish();
    } catch (e) {
      if (isStale(e)) await recoverFromStale(p.deletionApproveFailed(approving.loginId));
      else setModalError(errorMessage(e, t.common.requestFailed, lang));
    } finally {
      setBusy(false);
    }
  }

  async function confirmReject(payload: { reason: string }) {
    if (!rejecting) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.rejectUserDeletion(rejecting.userId, rejecting.id, rejecting.version, payload.reason);
      await finish();
    } catch (e) {
      if (isStale(e)) await recoverFromStale(p.deletionRejectFailed(rejecting.loginId));
      else setModalError(errorMessage(e, t.common.requestFailed, lang));
    } finally {
      setBusy(false);
    }
  }

  const transferIncomplete =
    approving !== null && ownsContent(approving) && disposition === "transfer" && !transferTo;

  return (
    <>
      <ReviewPane
        badges={<Badge variant="destructive">{p.kindDeletion}</Badge>}
        title={item.name || item.loginId}
        sub={item.loginId}
        alerts={
          <>
            {item.roles.length > 0 && (
              <Alert role="note">
                <TriangleAlert aria-hidden="true" />
                <AlertDescription>{p.deletionAdminNote}</AlertDescription>
              </Alert>
            )}
            <Alert role="note">
              <AlertDescription>{p.deletionNotice}</AlertDescription>
            </Alert>
          </>
        }
        facts={
          <>
            <Fact label={p.requestedAt} className="tabular-nums">
              <Timestamp value={item.requestedAt} />
            </Fact>
            <Fact label={p.department}>{item.department ?? "-"}</Fact>
            <Fact label={p.deletionStatusLabel}>{userStatusLabel(item.userStatus, false, lang)}</Fact>
            <Fact label={p.deletionRolesLabel}>
              {item.roles.length > 0
                ? item.roles.map((role) => roleLabel(role, lang)).join(", ")
                : "-"}
            </Fact>
            <Fact label={p.deletionOwnedLabel} wide testId="deletion-owned">
              {p.deletionOwned(item.ownedSkillCount, item.ownedArtifactCount)}
            </Fact>
            <Fact label={p.deletionReasonLabel} wide testId="deletion-reason" className={WRITTEN}>
              {item.reason}
            </Fact>
          </>
        }
        actions={
          <>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => openApprove(item)}
            >
              {p.deletionApprove}
            </Button>
            <Button
variant="outline"
              disabled={busy}
              onClick={() => {
                setModalError(null);
                setRejecting(item);
              }}
            >
              {p.rejectReasonBtn}
            </Button>
          </>
        }
      />
      {approving && (
        <ActionConfirmModal
          title={p.deletionApproveTitle}
          description={p.deletionApproveDesc(approving.loginId)}
          confirmLabel={p.deletionApproveConfirm}
          destructive
          requireReauth
          confirmBlocked={transferIncomplete}
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setApproving(null)}
          onConfirm={confirmApprove}
        >
          {ownsContent(approving) && (
            <div className="mt-4 space-y-2">
              <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                {p.dispositionLabel}
              </div>
              <p className="text-[12px] text-[var(--text-secondary)]">
                {p.deletionOwned(approving.ownedSkillCount, approving.ownedArtifactCount)}
              </p>
              <FilterMenu<Disposition>
                menuLabel={p.dispositionLabel}
                value={disposition}
                options={[
                  { value: "dispose", label: p.dispositionDispose },
                  { value: "transfer", label: p.dispositionTransfer },
                ]}
                onChange={(value) => {
                  setDisposition(value);
                  if (value === "dispose") setTransferTo(null);
                }}
              />
              {disposition === "transfer" && (
                <UserSearchInput
                  api={api}
                  lang={lang}
                  label={p.transferTargetLabel}
                  selected={transferTo}
                  unavailable={(user) =>
                    user.id === approving.userId ? p.transferSelf : null
                  }
                  onSelect={setTransferTo}
                />
              )}
            </div>
          )}
        </ActionConfirmModal>
      )}
      {rejecting && (
        <ActionConfirmModal
          title={p.deletionRejectTitle}
          description={p.deletionRejectDesc(rejecting.loginId)}
          confirmLabel={p.rejectModalConfirm}
          destructive
          requireReason
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setRejecting(null)}
          onConfirm={confirmReject}
        />
      )}
    </>
  );
}
