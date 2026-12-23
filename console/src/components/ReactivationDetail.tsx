import { useState } from "react";
import { Info } from "lucide-react";
import {
  type AdminApiClient,
  type AdminReactivationRequestDto,
} from "../lib/api-client";
import { describeFailure, errorMessage, isStaleRequest, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { BusyButton } from "./BusyButton";
import { Fact, ReviewPane, WRITTEN } from "./ReviewPane";
import { Timestamp } from "./Timestamp";
import { Alert, AlertDescription } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button, buttonVariants } from "./ui/button";

export interface ReactivationDetailProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  item: AdminReactivationRequestDto;
  /** The server confirmed a decision: the list moves on to the next request. */
  onDecided: () => Promise<void> | void;
  /** Found decided or changed elsewhere, and already reported: the list closes it and reloads. */
  onStale: () => Promise<void> | void;
  onError: (failure: Failure) => void;
}

/** A pending request to activate an account made inactive from disuse (ADR-0047). */
export function ReactivationDetail({
  api,
  lang = "ko",
  item,
  onDecided,
  onStale,
  onError,
}: ReactivationDetailProps) {
  const t = getMessages(lang);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  async function approve() {
    if (busy) return;
    setBusy(true);
    try {
      await api.approveReactivation(item.id, item.version);
      await onDecided();
    } catch (e) {
      onError(describeFailure(e, t.pending.reactivationApproveFailed(item.loginId), lang));
      if (isStaleRequest(e)) await onStale();
    } finally {
      setBusy(false);
    }
  }

  async function reject(payload: { reason: string }) {
    if (busy) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.rejectReactivation(item.id, item.version, payload.reason);
      setRejecting(false);
      await onDecided();
    } catch (e) {
      if (isStaleRequest(e)) {
        setRejecting(false);
        onError(describeFailure(e, t.pending.reactivationRejectFailed(item.loginId), lang));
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
        badges={<Badge variant="warn">{t.pending.kindReactivation}</Badge>}
        title={item.name}
        sub={item.loginId}
        alerts={
          <Alert variant="info" icon={<Info aria-hidden="true" />}>
            <AlertDescription>{t.pending.reactivationNotice}</AlertDescription>
          </Alert>
        }
        facts={
          <>
            <Fact label={t.pending.requestedAt} className="tabular-nums">
              <Timestamp value={item.requestedAt} />
            </Fact>
            <Fact label={t.pending.department}>{item.department ?? "-"}</Fact>
            <Fact label={t.pending.reactivationLastActive} wide className="tabular-nums">
              <Timestamp value={item.lastActiveAt} />
            </Fact>
            <Fact label={t.pending.reactivationReasonLabel} wide className={WRITTEN}>
              {item.reason}
            </Fact>
          </>
        }
        actions={
          <>
            <BusyButton
              disabled={busy}
              busy={busy && !rejecting}
              busyText={t.common.processing}
              onClick={() => void approve()}
              className={buttonVariants({ variant: "confirm" })}
            >
              {t.pending.reactivationApprove}
            </BusyButton>
            <Button
              variant="destructiveOutline"
              disabled={busy}
              onClick={() => {
                setModalError(null);
                setRejecting(true);
              }}
            >
              {t.pending.reactivationReject}
            </Button>
          </>
        }
      />

      {rejecting && (
        <ActionConfirmModal
          title={t.pending.reactivationRejectTitle}
          description={t.pending.reactivationRejectDesc(item.loginId)}
          confirmLabel={t.pending.reactivationRejectConfirm}
          destructive
          requireReason
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setRejecting(false)}
          onConfirm={reject}
        />
      )}
    </>
  );
}
