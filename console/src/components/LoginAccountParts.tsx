import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/cn";
import type { ConsoleMessages } from "../lib/i18n";
import { BusyButton } from "./BusyButton";

/** An account that signed in with the right password but is not approved (ADR-0044 decision 5). */
export type LoginNotice =
  | { kind: "pending" }
  | { kind: "rejected"; reason: string }
  | { kind: "revoked" }
  /** Made inactive from disuse; the holder may ask to be activated (ADR-0047). */
  | { kind: "dormant"; requestPending: boolean; rejectionReason: string };

/** The state of such an account as sign-in reports it, or `null` for any other failure. */
export function loginNoticeOf(code: string, details: unknown): LoginNotice | null {
  if (code === "account_pending") return { kind: "pending" };
  if (code === "account_revoked") return { kind: "revoked" };
  if (code === "account_dormant") {
    const d = details as { requestPending?: unknown; rejectionReason?: unknown } | null | undefined;
    return {
      kind: "dormant",
      requestPending: d?.requestPending === true,
      rejectionReason: typeof d?.rejectionReason === "string" ? d.rejectionReason : "",
    };
  }
  if (code === "account_rejected") {
    const reason = (details as { reason?: unknown } | null | undefined)?.reason;
    return { kind: "rejected", reason: typeof reason === "string" ? reason : "" };
  }
  return null;
}

/**
 * What an account made inactive from disuse sees: that it happened, and either a form asking for
 * activation or that the request is waiting. `onRequest` sends it with the password just typed.
 */
export function DormantNoticeCard({
  notice,
  t,
  submitting,
  error,
  onRequest,
}: {
  notice: Extract<LoginNotice, { kind: "dormant" }>;
  t: ConsoleMessages["login"];
  submitting: boolean;
  error: string | null;
  onRequest: (reason: string) => void;
}) {
  const n = t.notice;
  const [reason, setReason] = useState("");
  return (
    <Alert role="status" className="gap-1.5 p-3">
      <AlertTitle>
        <h2>{n.dormantTitle}</h2>
      </AlertTitle>
      {notice.requestPending ? (
        <AlertDescription>{n.dormantPending}</AlertDescription>
      ) : (
        <>
          {/* The reason is plain text an administrator wrote; it is never read as markup. */}
          {notice.rejectionReason && (
            <p className="break-words whitespace-pre-wrap">
              {n.dormantRejected(notice.rejectionReason)}
            </p>
          )}
          <AlertDescription>{n.dormantBody}</AlertDescription>
          <Field className="mt-1.5">
            <FieldLabel htmlFor="dormant-reason">{n.dormantReasonLabel}</FieldLabel>
            <Textarea
              id="dormant-reason"
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              className="max-h-48"
            />
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <div className="mt-1 flex justify-end">
            <BusyButton
              variant="outline"
              size="sm"
              busy={submitting}
              busyText={t.submitting}
              disabled={submitting || !reason.trim()}
              onClick={() => onRequest(reason.trim())}
            >
              {n.dormantSubmit}
            </BusyButton>
          </div>
        </>
      )}
    </Alert>
  );
}

/** Said in words, not as an error: waiting is not a failure, and a rejection can be corrected. */
export function LoginNoticeCard({
  notice,
  t,
}: {
  notice: Exclude<LoginNotice, { kind: "dormant" }>;
  t: ConsoleMessages["login"];
}) {
  const n = t.notice;
  const title =
    notice.kind === "pending" ? n.pendingTitle : notice.kind === "rejected" ? n.rejectedTitle : n.revokedTitle;
  const body =
    notice.kind === "pending" ? n.pendingBody : notice.kind === "rejected" ? null : n.revokedBody;
  return (
    <Alert role="status" className="gap-1.5 p-3">
      <AlertTitle>
        <h2>{title}</h2>
      </AlertTitle>
      {/* The reason is plain text an administrator wrote; it is never read as markup. */}
      {notice.kind === "rejected" && notice.reason && (
        <p className="break-words whitespace-pre-wrap">{n.rejectedReason(notice.reason)}</p>
      )}
      {body && <AlertDescription>{body}</AlertDescription>}
      {notice.kind === "rejected" && (
        <div className="mt-1 flex justify-end">
          <a
            href="/signup/resubmit"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            {n.resubmit}
          </a>
        </div>
      )}
    </Alert>
  );
}

/**
 * Links to the open account pages. They are the server's own, so they need no configured
 * address. Three equal columns: the first link at the left edge, the second centred, the third
 * at the right edge.
 */
export function LoginLinks({ t }: { t: ConsoleMessages["login"] }) {
  const link = "rounded-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";
  return (
    <nav
      aria-label={t.links.label}
      className="grid grid-cols-3 items-center border-t pt-4"
    >
      <a href="/recovery/login-id" className={`${link} justify-self-start`}>
        {t.links.forgotLoginId}
      </a>
      <a href="/recovery/password" className={`${link} justify-self-center`}>
        {t.links.forgotPassword}
      </a>
      <a href="/signup" className={`${link} justify-self-end`}>
        {t.links.signup}
      </a>
    </nav>
  );
}
