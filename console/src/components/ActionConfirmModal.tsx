import { useRef, useState, type ReactNode } from "react";
import { OctagonAlertIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { isImeComposing } from "../lib/ime";
import { BusyButton } from "./BusyButton";

export interface ActionConfirmModalProps {
  title: string;
  description: string;
  /** A consequence to weigh before confirming, shown apart from the description. */
  warning?: string;
  confirmLabel: string;
  destructive?: boolean;
  requireReason?: boolean;
  requireReauth?: boolean;
  /** Further choices the action needs, shown above the reason and password. */
  children?: ReactNode;
  /** Holds the confirm button back until those choices are complete. */
  confirmBlocked?: boolean;
  submitting: boolean;
  errorMessage?: string | null;
  lang?: ConsoleLanguage;
  onCancel: () => void;
  onConfirm: (payload: { reason: string; reauthPassword: string }) => Promise<void> | void;
}

export function ActionConfirmModal({
  title,
  description,
  warning,
  confirmLabel,
  destructive = false,
  requireReason = false,
  requireReauth = false,
  children,
  confirmBlocked = false,
  submitting,
  errorMessage,
  lang = "ko",
  onCancel,
  onConfirm,
}: ActionConfirmModalProps) {
  const [reason, setReason] = useState("");
  const [reauthPassword, setReauthPassword] = useState("");
  /**
   * The password stays read-only until it is focused, so the browser does not fill a saved password
   * before the administrator types it, as on the sign-in screen and 설정 > 비밀번호 변경.
   */
  const [reauthArmed, setReauthArmed] = useState(false);
  const t = getMessages(lang);
  const popup = useRef<HTMLDivElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);

  const canSubmit =
    !submitting &&
    !confirmBlocked &&
    (!requireReason || reason.trim().length > 0) &&
    (!requireReauth || reauthPassword.length > 0);

  async function handleSubmit() {
    if (!canSubmit) return;
    await onConfirm({ reason: reason.trim(), reauthPassword });
  }

  return (
    <Dialog
      open
      // A press outside must not throw away a reason being written.
      disablePointerDismissal
      onOpenChange={(open, details) => {
        if (open || submitting) return;
        // Escape while composing Hangul ends the composition, not the dialog.
        const event = details.event;
        if (event instanceof KeyboardEvent && (event.isComposing || event.keyCode === 229)) return;
        onCancel();
      }}
    >
      <DialogContent
        ref={popup}
        showCloseButton={false}
        // Never the password: focusing it is what lets the browser fill it in.
        initialFocus={requireReason ? reasonInput : popup}
        className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-8 leading-snug">
            {destructive && (
              <OctagonAlertIcon className="size-4 shrink-0 text-destructive" aria-hidden="true" />
            )}
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogClose
          aria-label={t.common.close}
          disabled={submitting}
          render={<Button variant="ghost" size="icon-sm" className="absolute top-2 right-2" />}
        >
          <XIcon aria-hidden="true" />
        </DialogClose>

        {warning && (
          <Alert role="note">
            <TriangleAlertIcon aria-hidden="true" />
            <AlertDescription>{warning}</AlertDescription>
          </Alert>
        )}

        {children && <div className="[&>:first-child]:mt-0">{children}</div>}

        {(requireReason || requireReauth) && (
          <FieldGroup className="gap-4">
            {requireReason && (
              <Field>
                <FieldLabel htmlFor="action-reason-input">{t.modal.reasonLabel}</FieldLabel>
                <Textarea
                  ref={reasonInput}
                  id="action-reason-input"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !isImeComposing(e)) {
                      void handleSubmit();
                    }
                  }}
                  placeholder={t.modal.reasonPlaceholder}
                />
              </Field>
            )}
            {requireReauth && (
              <Field>
                <FieldLabel htmlFor="action-reauth-input">{t.modal.reauthLabel}</FieldLabel>
                <Input
                  id="action-reauth-input"
                  type="password"
                  autoComplete="off"
                  readOnly={!reauthArmed}
                  onFocus={() => setReauthArmed(true)}
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore
                  data-form-type="other"
                  value={reauthPassword}
                  onChange={(e) => setReauthPassword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !isImeComposing(e)) {
                      void handleSubmit();
                    }
                  }}
                  placeholder={t.modal.reauthPlaceholder}
                />
              </Field>
            )}
          </FieldGroup>
        )}

        {errorMessage && (
          <Alert variant="destructive">
            <OctagonAlertIcon aria-hidden="true" />
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={submitting}>
            {t.common.cancel}
          </Button>
          <BusyButton
            onClick={() => void handleSubmit()}
            disabled={!canSubmit}
            busy={submitting}
            busyText={t.common.processing}
            className={buttonVariants({ variant: destructive ? "destructive" : "default" })}
          >
            {confirmLabel}
          </BusyButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
