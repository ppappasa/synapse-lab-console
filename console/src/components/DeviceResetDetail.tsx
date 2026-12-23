import { useState } from "react";
import { Info, TriangleAlert } from "lucide-react";
import {
  type AdminApiClient,
  type AdminDeviceResetRequestDto,
} from "../lib/api-client";
import { describeFailure, errorMessage, isStaleRequest, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { Fact, ReviewPane, WRITTEN } from "./ReviewPane";
import { Timestamp } from "./Timestamp";
import { Alert, AlertDescription } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

export interface DeviceResetDetailProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  item: AdminDeviceResetRequestDto;
  /** The signed-in administrator's account ID: nobody decides their own request. */
  adminId: string;
  /** An administrator account's request is decided by a system administrator only. */
  isSystemAdmin: boolean;
  /** The server confirmed a decision: the list moves on to the next request. */
  onDecided: () => Promise<void> | void;
  /** Found decided or changed elsewhere, and already reported: the list closes it and reloads. */
  onStale: () => Promise<void> | void;
  onError: (failure: Failure) => void;
}

/**
 * A pending request to remove an account's registered device (ADR-0050 decision 5). Approving
 * needs the decider's password again; the screen tells them to verify the person outside the
 * system first.
 */
export function DeviceResetDetail({
  api,
  lang = "ko",
  item,
  adminId,
  isSystemAdmin,
  onDecided,
  onStale,
  onError,
}: DeviceResetDetailProps) {
  const t = getMessages(lang);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<"approve" | "reject" | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  // The server refuses these too; the screen says why before the click.
  const blockedReason =
    item.userId === adminId
      ? t.pending.deviceResetOwnRequest
      : item.requesterIsAdmin && !isSystemAdmin
      ? t.pending.deviceResetNeedsSystemAdmin
      : null;

  async function decide(payload: { reason: string; reauthPassword: string }) {
    if (busy || !asking) return;
    const approving = asking === "approve";
    setBusy(true);
    setModalError(null);
    try {
      if (approving) {
        await api.reauth(payload.reauthPassword);
        await api.approveDeviceReset(item.id, item.version);
      } else {
        await api.rejectDeviceReset(item.id, item.version, payload.reason);
      }
      setAsking(null);
      await onDecided();
    } catch (e) {
      if (isStaleRequest(e)) {
        setAsking(null);
        onError(
          describeFailure(
            e,
            approving
              ? t.pending.deviceResetApproveFailed(item.loginId)
              : t.pending.deviceResetRejectFailed(item.loginId),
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
        badges={<Badge variant="warn">{t.pending.kindDeviceReset}</Badge>}
        title={item.name}
        sub={item.loginId}
        alerts={
          <>
            {blockedReason && (
              <Alert variant="warning" icon={<TriangleAlert aria-hidden="true" />}>
                <AlertDescription>{blockedReason}</AlertDescription>
              </Alert>
            )}
            <Alert variant="info" icon={<Info aria-hidden="true" />}>
              <AlertDescription>
                {t.pending.deviceResetNotice}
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
            <Fact label={t.pending.deviceResetDeviceLabel} wide>
              {item.deviceName}{" "}
              <span className="tabular-nums text-[var(--text-muted)]">
                (<Timestamp value={item.deviceRegisteredAt} />)
              </span>
            </Fact>
            <Fact label={t.pending.deviceResetReasonLabel} wide className={WRITTEN}>
              {item.reason}
            </Fact>
          </>
        }
        actions={
          <>
            <Button
              variant="confirm"
              disabled={busy || blockedReason !== null}
              onClick={() => open("approve")}
            >
              {t.pending.deviceResetApprove}
            </Button>
            <Button
              variant="destructiveOutline"
              disabled={busy || blockedReason !== null}
              onClick={() => open("reject")}
            >
              {t.pending.deviceResetReject}
            </Button>
          </>
        }
      />

      {asking === "approve" && (
        <ActionConfirmModal
          title={t.pending.deviceResetApproveTitle}
          description={t.pending.deviceResetApproveDesc(item.loginId)}
          confirmLabel={t.pending.deviceResetApproveConfirm}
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
          title={t.pending.deviceResetRejectTitle}
          description={t.pending.deviceResetRejectDesc(item.loginId)}
          confirmLabel={t.pending.deviceResetRejectConfirm}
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
