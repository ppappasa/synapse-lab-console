import { useEffect, useRef, useState } from "react";
import {
  type AdminApiClient,
  type AdminUserDetailResponse,
  type AdminUserListItemDto,
} from "../lib/api-client";
import { isDetailLocked } from "../lib/account-lock";
import { describeFailure, errorMessage, isStaleRequest, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { BusyButton } from "./BusyButton";
import { ContactRows } from "./ContactRows";
import { Fact, ReviewPane, ReviewSkeleton, WRITTEN } from "./ReviewPane";
import { UserStatusInline } from "./StatusIndicator";
import { TermsAgreement } from "./TermsAgreement";
import { Timestamp } from "./Timestamp";
import { Badge } from "./ui/badge";
import { Button, buttonVariants } from "./ui/button";

interface SignupReviewDetailProps {
  api: AdminApiClient;
  lang: ConsoleLanguage;
  item: AdminUserListItemDto;
  /** The server confirmed a decision: the list moves on to the next request. */
  onDecided: () => Promise<void> | void;
  /** Found decided or changed elsewhere, and already reported: the list closes it and reloads. */
  onStale: () => Promise<void> | void;
  /** The detail could not be read, which was already reported. */
  onUnreadable: () => void;
  onError: (failure: Failure) => void;
}

/** The review of one signup, first or resubmitted. Render it with the request's `key`. */
export function SignupReviewDetail({
  api,
  lang,
  item,
  onDecided,
  onStale,
  onUnreadable,
  onError,
}: SignupReviewDetailProps) {
  const t = getMessages(lang);
  const [detail, setDetail] = useState<AdminUserDetailResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const unread = useRef<(e: unknown) => void>(() => undefined);
  unread.current = (e) => {
    onError(describeFailure(e, t.common.detailLoadFailed(item.loginId), lang));
    if (isStaleRequest(e)) void onStale();
    else onUnreadable();
  };
  useEffect(() => {
    let active = true;
    api
      .getUserDetail(item.id)
      .then((read) => active && setDetail(read))
      .catch((e) => active && unread.current(e));
    return () => {
      active = false;
    };
  }, [api, item.id]);

  if (!detail) return <ReviewSkeleton label={t.queue.loading} />;

  async function approve(read: AdminUserDetailResponse) {
    if (busy) return;
    setBusy(true);
    try {
      await api.approveUser(read.id, read.version);
      await onDecided();
    } catch (e) {
      onError(describeFailure(e, t.pending.approveFailed(read.loginId), lang));
      if (isStaleRequest(e)) await onStale();
    } finally {
      setBusy(false);
    }
  }

  async function reject(read: AdminUserDetailResponse, reason: string) {
    if (busy) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.rejectUser(read.id, read.version, reason);
      setRejecting(false);
      await onDecided();
    } catch (e) {
      if (isStaleRequest(e)) {
        setRejecting(false);
        onError(describeFailure(e, t.pending.rejectFailed(read.loginId), lang));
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
          <>
            {/* The kind of the request, as in the list; a locked account also says so. */}
            <Badge variant={item.resubmitted ? "warn" : "ok"}>
              {item.resubmitted ? t.pending.kindResubmit : t.pending.kindSignup}
            </Badge>
            {isDetailLocked(detail) && (
              <UserStatusInline status={detail.status} locked lang={lang} pill />
            )}
          </>
        }
        title={detail.name}
        sub={detail.loginId}
        facts={
          <>
            <Fact label={t.pending.requestedAt} className="tabular-nums">
              <Timestamp value={detail.createdAt} />
            </Fact>
            <Fact label={t.pending.department}>{detail.department ?? "-"}</Fact>
            {/* Masked until the audited reveal (ADR-0026). */}
            <div className="review-fact">
              <ContactRows
                emailMasked={detail.emailMasked}
                phoneMasked={detail.phoneMasked}
                reveal={() => api.revealUserContact(detail.id)}
                lang={lang}
                onError={onError}
                labelClassName="text-[var(--text-muted)]"
                testIdPrefix="pending"
              />
            </div>
            <Fact label={t.pending.requestedGroupLabel}>
              {detail.requestedGroup ? detail.requestedGroup.name : t.pending.requestedGroupNone}
            </Fact>
            <Fact label={t.pending.purposeLabel} wide testId="pending-purpose" className={WRITTEN}>
              {detail.purpose || "-"}
            </Fact>
            <div className="review-fact col-span-full">
              <TermsAgreement version={detail.termsVersion} text={detail.termsText} lang={lang} />
            </div>
          </>
        }
        actions={
          <>
            <BusyButton
              busy={busy && !rejecting}
              busyText={t.common.processing}
              disabled={busy}
              onClick={() => void approve(detail)}
              className={buttonVariants({ variant: "confirm" })}
            >
              {t.pending.approveConfirm}
            </BusyButton>
            <Button
              variant="destructiveOutline"
              disabled={busy}
              onClick={() => {
                setModalError(null);
                setRejecting(true);
              }}
            >
              {t.pending.rejectReasonBtn}
            </Button>
          </>
        }
      />
      {rejecting && (
        <ActionConfirmModal
          title={t.pending.rejectModalTitle}
          description={t.pending.rejectModalDesc(detail.loginId)}
          confirmLabel={t.pending.rejectModalConfirm}
          destructive
          requireReason
          submitting={busy}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setRejecting(false)}
          onConfirm={(payload) => reject(detail, payload.reason)}
        />
      )}
    </>
  );
}
