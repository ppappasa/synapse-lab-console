import { useState } from "react";
import { createPortal } from "react-dom";
import { ClipboardCopy, Info, TriangleAlert, UserRound } from "lucide-react";
import {
  type AdminApiClient,
  type AdminPasswordResetResponse,
  type AdminRecoveryRequestDto,
} from "../lib/api-client";
import { describeFailure, errorMessage, isStaleRequest, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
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
        badges={<Badge variant="warn">{t.pending.kindRecovery}</Badge>}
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
              variant="confirm"
              disabled={busy || blockedReason !== null}
              onClick={() => open("approve")}
            >
              {isPassword ? t.pending.recoveryApprovePassword : t.pending.recoveryApproveLoginId}
            </Button>
            <Button
              variant="destructiveOutline"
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
  return handed.kind === "PASSWORD" ? (
    <TempPasswordDialog
      loginId={handed.account}
      issued={handed.issued}
      lang={lang}
      onClose={onClose}
    />
  ) : (
    <LoginIdDialog
      accountLabel={handed.account}
      loginId={handed.loginId}
      lang={lang}
      onClose={onClose}
    />
  );
}

/** The one-time reveal of a login ID, closed by hand. */
function LoginIdDialog({
  accountLabel,
  loginId,
  lang,
  onClose,
}: {
  accountLabel: string;
  loginId: string;
  lang: ConsoleLanguage;
  onClose: () => void;
}) {
  const t = getMessages(lang);
  const [copied, setCopied] = useState<boolean | null>(null);

  async function copy() {
    try {
      // `clipboard` is missing outside a secure context, such as plain HTTP on an intranet.
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(loginId);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="recovery-login-id-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4"
    >
      <div className="w-full max-w-md rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-sheet)] p-5">
        <div className="flex items-center gap-2">
          <UserRound
            className="h-4 w-4 shrink-0 text-[var(--status-info)]"
            strokeWidth={2.1}
            aria-hidden="true"
          />
          <h2
            id="recovery-login-id-title"
            className="text-[15.5px] font-bold tracking-[-0.015em] text-[var(--text-primary)]"
          >
            {t.pending.recoveryLoginIdTitle}
          </h2>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
          {t.pending.recoveryLoginIdDesc(accountLabel)}
        </p>
        <code className="mt-3 block select-all break-all rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-subtle)] px-3 py-2 font-mono text-[13px] text-[var(--text-primary)]">
          {loginId}
        </code>
        <p className="mt-2 text-[12px] text-[var(--text-muted)]">{t.pending.recoveryLoginIdOnce}</p>
        <p aria-live="polite" className="mt-1 min-h-[1.5em] text-[12px] text-[var(--text-secondary)]">
          {copied === null ? "" : copied ? t.tempPassword.copied : t.tempPassword.copyFailed}
        </p>
        <div className="mt-3 flex items-center justify-end gap-2 border-t border-[var(--border-soft)] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[var(--radius-md)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            {t.pending.recoveryLoginIdClose}
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => void copy()}
            className="btn-outline inline-flex items-center gap-1.5 rounded-[var(--radius-md)] px-3.5 py-1.5 text-[12.5px] font-semibold"
          >
            <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.common.copy}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
