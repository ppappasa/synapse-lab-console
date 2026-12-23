import { useState } from "react";
import { Info, TriangleAlert, UserRound } from "lucide-react";
import {
  type AdminApiClient,
  type AdminPasswordResetResponse,
  type AdminRecoveryRequestDto,
} from "../lib/api-client";
import { describeFailure, errorMessage, isStaleRequest, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { OneTimeValueDialog } from "./OneTimeValueDialog";
import { Fact, ReviewPane } from "./ReviewPane";
import { TempPasswordDialog } from "./TempPasswordDialog";
import { Timestamp } from "./Timestamp";
import { Alert, AlertDescription } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

export interface RecoveryRequestDetailProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  item: AdminRecoveryRequestDto;
  /** The signed-in administrator's account ID: nobody decides their own request. */
  adminId: string;
  /** A group leader's or deputy approver's request is decided by a system administrator only. */
  isSystemAdmin: boolean;
  /** The server confirmed a decision: the list moves on to the next request. */
  onDecided: () => Promise<void> | void;
  /** Found decided or changed elsewhere, and already reported: the list closes it and reloads. */
  onStale: () => Promise<void> | void;
  /** The one-time result. The screen shows it, since this review closes for the next request. */
  onHanded: (handed: HandedRecovery) => void;
  onError: (failure: Failure) => void;
}

/** What approving handed the approver, shown once and held in memory only. */
export type HandedRecovery =
  | { kind: "PASSWORD"; account: string; issued: AdminPasswordResetResponse }
  | { kind: "LOGIN_ID"; account: string; loginId: string };

/**
 * A pending request for help with a forgotten password or login ID, made on the open page without
 * signing in (ADR-0044 decision 6, ADR-0053). The screen tells the approver to confirm the person
 * outside the system first; the result is shown once, to the approver, who hands it over.
 */
export function RecoveryRequestDetail({
  api,
  lang = "ko",
  item,
  adminId,
  isSystemAdmin,
  onDecided,
  onStale,
  onHanded,
  onError,
}: RecoveryRequestDetailProps) {
  const t = getMessages(lang);
  const isPassword = item.kind === "PASSWORD";
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<"approve" | "reject" | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  // The server refuses these too; the screen says why before the click.
  const blockedReason =
    item.userId === adminId
      ? t.pending.recoveryOwnRequest
      : item.accountIsProtected && !isSystemAdmin
      ? t.pending.recoveryNeedsSystemAdmin
      : null;

  async function decide(payload: { reason: string; reauthPassword: string }) {
    if (busy || !asking) return;
    const approving = asking === "approve";
    setBusy(true);
    setModalError(null);
    try {
      if (approving) {
        await api.reauth(payload.reauthPassword);
        const done = await api.approveRecovery(item.id, item.version);
        setAsking(null);
        if (done.kind === "PASSWORD" && done.temporaryPassword && done.expiresAt) {
          onHanded({
            kind: "PASSWORD",
            account: item.loginId,
            issued: { temporaryPassword: done.temporaryPassword, expiresAt: done.expiresAt },
          });
        } else if (done.loginId) {
          onHanded({ kind: "LOGIN_ID", account: item.loginId, loginId: done.loginId });
        }
        await onDecided();
      } else {
        await api.rejectRecovery(item.id, item.version, payload.reason);
        setAsking(null);
        await onDecided();
      }
    } catch (e) {
      if (isStaleRequest(e)) {
        setAsking(null);
        onError(
          describeFailure(
            e,
            approving
              ? t.pending.recoveryApproveFailed(item.loginId)
              : t.pending.recoveryRejectFailed(item.loginId),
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

  function open(kind: "approve" | "reject") {
    setModalError(null);
    setAsking(kind);
  }

  return (
    <>
      <ReviewPane
        badges={<Badge variant="outline">{t.pending.kindRecovery}</Badge>}
        title={item.name}
        sub={item.loginId}
        alerts={
          <>
            {blockedReason && (
              <Alert role="note">
                <TriangleAlert aria-hidden="true" />
                <AlertDescription>{blockedReason}</AlertDescription>
              </Alert>
            )}
            <Alert role="note">
                <Info aria-hidden="true" />
              <AlertDescription>
                {isPassword ? t.pending.recoveryNoticePassword : t.pending.recoveryNoticeLoginId}
              </AlertDescription>
            </Alert>
          </>
        }
        facts={
          <>
            <Fact label={t.pending.requestedAt} className="tabular-nums">
              <Timestamp value={item.requestedAt} />
            </Fact>
            <Fact label={t.pending.department}>{item.department ?? "-"}</Fact>
            <Fact label={t.pending.recoveryAskedLabel} wide>
              {isPassword ? t.pending.recoveryKindPassword : t.pending.recoveryKindLoginId}
            </Fact>
          </>
        }
        actions={
          <>
            <Button
              disabled={busy || blockedReason !== null}
              onClick={() => open("approve")}
            >
              {isPassword ? t.pending.recoveryApprovePassword : t.pending.recoveryApproveLoginId}
            </Button>
            <Button
              variant="destructive"
              disabled={busy || blockedReason !== null}
              onClick={() => open("reject")}
            >
              {t.pending.recoveryReject}
            </Button>
          </>
        }
      />

      {asking === "approve" && (
        <ActionConfirmModal
          title={
            isPassword
              ? t.pending.recoveryApproveTitlePassword
              : t.pending.recoveryApproveTitleLoginId
          }
          description={
            isPassword
              ? t.pending.recoveryApproveDescPassword(item.loginId)
              : t.pending.recoveryApproveDescLoginId(item.loginId)
          }
          confirmLabel={
            isPassword
              ? t.pending.recoveryApproveConfirmPassword
              : t.pending.recoveryApproveConfirmLoginId
          }
          requireReauth
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setAsking(null)}
          onConfirm={decide}
        />
      )}
      {asking === "reject" && (
        <ActionConfirmModal
          title={t.pending.recoveryRejectTitle}
          description={t.pending.recoveryRejectDesc(item.loginId)}
          confirmLabel={t.pending.recoveryRejectConfirm}
          destructive
          requireReason
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setAsking(null)}
          onConfirm={decide}
        />
      )}
    </>
  );
}

/** Shows what an approved request handed over, until it is closed by hand. */
export function HandedRecoveryDialog({
  handed,
  lang,
  onClose,
}: {
  handed: HandedRecovery;
  lang: ConsoleLanguage;
  onClose: () => void;
}) {
  const t = getMessages(lang);
  return handed.kind === "PASSWORD" ? (
    <TempPasswordDialog
      loginId={handed.account}
      issued={handed.issued}
      lang={lang}
      onClose={onClose}
    />
  ) : (
    <OneTimeValueDialog
      icon={<UserRound className="size-4 shrink-0" aria-hidden="true" />}
      title={t.pending.recoveryLoginIdTitle}
      description={t.pending.recoveryLoginIdDesc(handed.account)}
      value={handed.loginId}
      note={t.pending.recoveryLoginIdOnce}
      closeLabel={t.pending.recoveryLoginIdClose}
      lang={lang}
      onClose={onClose}
    />
  );
}
