import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import {
  type AdminApiClient,
  type AdminSkillDeletionRequestDto,
} from "../lib/api-client";
import {
  errorMessage,
  explainFailure,
  isStaleRequest,
  type Failure,
} from "../lib/admin-errors";
import {
  getMessages,
  userStatusLabel,
  type ConsoleLanguage,
} from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { Fact, PersonName, ReviewPane, SummaryText } from "./ReviewPane";
import { Timestamp } from "./Timestamp";
import { Alert, AlertDescription } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

export interface SkillDeletionDetailProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  item: AdminSkillDeletionRequestDto;
  /** The server confirmed a decision: the list moves on to the next request. */
  onDecided: () => Promise<void> | void;
  /** Found decided or changed elsewhere, and already reported: the list closes it and reloads. */
  onStale: () => Promise<void> | void;
  onError: (failure: Failure) => void;
}

/**
 * The detail of one deletion request with its approve and reject dialogs (ADR-0018).
 */
export function SkillDeletionDetail({
  api,
  lang = "ko",
  item,
  onDecided,
  onStale,
  onError,
}: SkillDeletionDetailProps) {
  const [approving, setApproving] =
    useState<AdminSkillDeletionRequestDto | null>(null);
  const [rejecting, setRejecting] =
    useState<AdminSkillDeletionRequestDto | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const t = getMessages(lang);

  async function finish() {
    setApproving(null);
    setRejecting(null);
    await onDecided();
  }

  async function recoverFromStale(title: string) {
    setApproving(null);
    setRejecting(null);
    onError(explainFailure(title, t.reviews.deletionAlreadyDecided));
    await onStale();
  }

  async function confirmApprove(payload: { reauthPassword: string }) {
    if (!approving) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.reauth(payload.reauthPassword);
      await api.approveSkillDeletion(
        approving.skillId,
        approving.id,
        approving.version,
      );
      await finish();
    } catch (e) {
      if (isStaleRequest(e))
        await recoverFromStale(
          t.reviews.deletionApproveFailed(approving.skillName),
        );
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
      await api.rejectSkillDeletion(
        rejecting.skillId,
        rejecting.id,
        rejecting.version,
        payload.reason,
      );
      await finish();
    } catch (e) {
      if (isStaleRequest(e))
        await recoverFromStale(
          t.reviews.deletionRejectFailed(rejecting.skillName),
        );
      else setModalError(errorMessage(e, t.common.requestFailed, lang));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ReviewPane
        badges={<Badge variant="destructive">{t.reviews.kindDeletion}</Badge>}
        title={item.skillName}
        mono
        summary={<SummaryText label={t.reviews.deletionReasonLabel}>{item.reason}</SummaryText>}
        alerts={
          <>
            {item.hasPendingVersion && (
              <Alert role="note">
                <TriangleAlert aria-hidden="true" />
                <AlertDescription>{t.reviews.deletionPendingVersion}</AlertDescription>
              </Alert>
            )}
            <Alert role="note">
              <AlertDescription>{t.reviews.deletionNotice}</AlertDescription>
            </Alert>
          </>
        }
        facts={
          <>
            <Fact label={t.reviews.deletionOwnerLabel}>
              <PersonName name={item.ownerName} loginId={item.ownerLoginId} />
              {item.ownerStatus !== "ACTIVE" && (
                <span className="ml-2 text-muted-foreground">
                  {userStatusLabel(item.ownerStatus, false, lang)}
                </span>
              )}
            </Fact>
            <Fact label={t.reviews.deletionRequesterLabel} className="font-mono">
              {item.requestedByLoginId ?? "-"}
            </Fact>
            <Fact label={t.reviews.deletionImpactLabel}>
              {t.reviews.deletionImpact(item.stats.installerCount, item.stats.downloadCount)}
            </Fact>
            <Fact label={t.reviews.requestedAtLabel} className="tabular-nums">
              <Timestamp value={item.requestedAt} />
            </Fact>
          </>
        }
        actions={
          <>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => {
                setModalError(null);
                setApproving(item);
              }}
            >
              {t.reviews.deletionApprove}
            </Button>
            <Button
variant="outline"
              disabled={busy}
              onClick={() => {
                setModalError(null);
                setRejecting(item);
              }}
            >
              {t.reviews.reject}
            </Button>
          </>
        }
      />
      {approving && (
        <ActionConfirmModal
          title={t.reviews.deletionApproveTitle}
          description={t.reviews.deletionApproveDesc(approving.skillName)}
          confirmLabel={t.reviews.deletionApproveConfirm}
          destructive
          requireReauth
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setApproving(null)}
          onConfirm={confirmApprove}
        />
      )}
      {rejecting && (
        <ActionConfirmModal
          title={t.reviews.deletionRejectTitle}
          description={t.reviews.deletionRejectDesc(rejecting.skillName)}
          confirmLabel={t.reviews.rejectConfirm}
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
