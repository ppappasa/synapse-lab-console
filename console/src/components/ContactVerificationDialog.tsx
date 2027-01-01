import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  ApiClientError,
  type AccountContactVerificationDto,
  type AdminAccountResponse,
  type AdminApiClient,
} from "../lib/api-client";
import { describeFailure, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { isImeComposing } from "../lib/ime";
import { BusyButton } from "./BusyButton";
import { ConsoleDialog } from "./ConsoleDialog";

/** Which contact detail is being proven. */
export type ContactChannel = "email" | "phone";

export interface ContactVerificationDialogProps {
  api: AdminApiClient;
  channel: ContactChannel;
  /** The account as the page last loaded it: the address or number and where a code stands. */
  account: AdminAccountResponse;
  lang?: ConsoleLanguage;
  /** The server confirmed the code; the account comes back with the detail verified. */
  onVerified: (account: AdminAccountResponse) => void;
  onClose: () => void;
}

/** How often the account is read again while a code is still being sent, and how many times. */
const POLL_MS = 3000;
const POLL_LIMIT = 20;

const stateOf = (account: AdminAccountResponse, channel: ContactChannel) =>
  channel === "email" ? account.emailVerification : account.phoneVerification;

/**
 * Proves the account's email address or phone number (issue #93, ADR-0054, ADR-0056). The page
 * asks the server to send a six-digit code to what is on file and shows what the server says about
 * it: queued, accepted by the mail server or SMS gateway, or failed. Nothing here says "sent"
 * before the server does. The code is typed by hand (digits only) and checked by the server, which
 * counts the wrong tries; the dialog closes only when the server confirmed. The address or number
 * is shown as plain text.
 */
export function ContactVerificationDialog({
  api,
  channel,
  account,
  lang = "ko",
  onVerified,
  onClose,
}: ContactVerificationDialogProps) {
  const t = getMessages(lang);
  const v = channel === "email" ? t.account.emailVerification : t.account.phoneVerification;
  const destination = (channel === "email" ? account.email : account.phone) ?? "";
  const initial = stateOf(account, channel);
  const [state, setState] = useState<AccountContactVerificationDto>(initial);
  /** When another code may be asked for, on this browser's clock. */
  const [resendAt, setResendAt] = useState<number | null>(
    initial.pending ? Date.now() + initial.pending.resendAfterSeconds * 1000 : null,
  );
  const [now, setNow] = useState(() => Date.now());
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [checking, setChecking] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const busy = sending || checking;
  const pending = state.pending ?? null;
  const delivery = pending?.delivery ?? null;

  // A clock for the wait before another code may be asked for.
  useEffect(() => {
    if (resendAt === null || resendAt <= Date.now()) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [resendAt]);

  const reload = useCallback(async () => {
    const fresh = await api.getAccount();
    const next = stateOf(fresh, channel);
    setState(next);
    if (next.pending) {
      setResendAt(Date.now() + next.pending.resendAfterSeconds * 1000);
      setNow(Date.now());
    } else {
      setResendAt(null);
    }
    return fresh;
  }, [api, channel]);

  // While the code is still being sent, ask the server how it went.
  useEffect(() => {
    if (delivery !== "QUEUED") return;
    let tries = 0;
    let active = true;
    const timer = window.setInterval(() => {
      tries += 1;
      if (tries > POLL_LIMIT) {
        window.clearInterval(timer);
        return;
      }
      reload().catch(() => {
        if (active) window.clearInterval(timer);
      });
    }, POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [delivery, reload]);

  const waitSeconds = resendAt === null ? 0 : Math.max(0, Math.ceil((resendAt - now) / 1000));

  async function send() {
    if (busy || waitSeconds > 0) return;
    setSending(true);
    setFailure(null);
    setCodeError(null);
    try {
      await (channel === "email"
        ? api.requestEmailVerification()
        : api.requestPhoneVerification());
      setCode("");
      await reload();
    } catch (e) {
      setFailure(describeFailure(e, v.requestFailed, lang));
      // A refusal may mean the state on screen is stale (already verified, mail gone).
      void reload().catch(() => undefined);
    } finally {
      setSending(false);
    }
  }

  async function confirm() {
    if (busy || !/^\d{6}$/.test(code)) return;
    setChecking(true);
    setFailure(null);
    setCodeError(null);
    try {
      const verified = await (channel === "email"
        ? api.confirmEmailVerification(code)
        : api.confirmPhoneVerification(code));
      onVerified(verified);
    } catch (e) {
      if (e instanceof ApiClientError && e.body.code === "verification_code_invalid") {
        const left = (e.body.details as { remainingAttempts?: number } | undefined)
          ?.remainingAttempts;
        setCodeError(typeof left === "number" ? v.wrongCode(left) : v.wrongCodeNoneLeft);
        setCode("");
        if (typeof left !== "number") void reload().catch(() => undefined);
      } else {
        setFailure(describeFailure(e, v.confirmFailed, lang));
      }
    } finally {
      setChecking(false);
    }
  }

  function onEnter(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !isImeComposing(e)) {
      e.preventDefault();
      void confirm();
    }
  }

  const deliveryText =
    delivery === "QUEUED" ? v.queued : delivery === "SENT" ? v.sent : delivery === "FAILED" ? v.failed : null;
  const sendLabel = pending ? v.resendButton : v.sendButton;

  return (
    <ConsoleDialog
      title={v.title}
      description={<span className="break-words">{v.desc(destination)}</span>}
      failure={failure}
      onDismissFailure={() => setFailure(null)}
      busy={busy}
      lang={lang}
      onClose={onClose}
      footer={
        <Button variant="outline" onClick={onClose} disabled={busy}>
          {v.close}
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <BusyButton
          onClick={() => void send()}
          disabled={busy || waitSeconds > 0}
          busy={sending}
          busyText={t.common.processing}
          variant={pending ? "outline" : "default"}
        >
          {sendLabel}
        </BusyButton>
        {waitSeconds > 0 && (
          <span data-testid={`${channel}-resend-wait`} className="text-muted-foreground">
            {v.resendWait(waitSeconds)}
          </span>
        )}
      </div>

      {deliveryText && (
        <p
          role="status"
          data-testid={`${channel}-delivery`}
          data-delivery={delivery ?? undefined}
          className={delivery === "FAILED" ? "text-destructive" : undefined}
        >
          {deliveryText}
        </p>
      )}

      {pending && delivery !== "FAILED" && (
        <Field data-invalid={codeError ? true : undefined}>
          <FieldLabel htmlFor={`${channel}-code`}>{v.codeLabel}</FieldLabel>
          <div className="flex items-center gap-2">
            <Input
              id={`${channel}-code`}
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              maxLength={6}
              spellCheck={false}
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                setCodeError(null);
              }}
              onKeyDown={onEnter}
              aria-invalid={codeError ? true : undefined}
              aria-describedby={codeError ? `${channel}-code-error` : undefined}
              disabled={checking}
              className="w-40 text-center font-mono tracking-[0.3em]"
            />
            <BusyButton
              onClick={() => void confirm()}
              disabled={busy || !/^\d{6}$/.test(code)}
              busy={checking}
              busyText={t.common.processing}
              variant="default"
            >
              {v.confirmButton}
            </BusyButton>
          </div>
          {codeError && <FieldError id={`${channel}-code-error`}>{codeError}</FieldError>}
        </Field>
      )}
    </ConsoleDialog>
  );
}
