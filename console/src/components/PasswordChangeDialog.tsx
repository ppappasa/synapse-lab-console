import { useState, type KeyboardEvent, type ReactNode } from "react";
import { EyeIcon, EyeOffIcon, TriangleAlertIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import type { AdminApiClient } from "../lib/api-client";
import {
  describeFailure,
  passwordCheckMessage,
  passwordLockSeconds,
  type Failure,
} from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { isImeComposing } from "../lib/ime";
import { BusyButton } from "./BusyButton";
import { ConsoleDialog } from "./ConsoleDialog";

export interface PasswordChangeDialogProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  /** The password checks are locked (ADR-0033): the form cannot be sent until the lock ends. */
  locked?: boolean;
  /** A refusal said the checks are locked for this many seconds. */
  onLocked?: (seconds: number) => void;
  /** The server confirmed the change; the dialog closes right after. */
  onChanged?: () => void;
  onClose: () => void;
}

type FieldName = "current" | "next" | "confirm";

const HIDDEN: Record<FieldName, boolean> = { current: false, next: false, confirm: false };

/**
 * The signed-in account changes its own password, in a dialog opened from 설정 > 계정 (issue #62).
 * It closes when the server confirmed the change, by its cancel button, its X or Escape; none of
 * them works while the request runs. Success is not announced (ADR-0010): the change stays in the
 * audit log. The confirmation is compared here and never sent. The current password is always typed
 * by hand: the browser must not fill in the password it saved at sign-in, or anyone at an
 * unattended console could change it. Each field has its own eye button that shows the typed
 * password as plain text until it is pressed again.
 */
export function PasswordChangeDialog({
  api,
  lang = "ko",
  locked = false,
  onLocked,
  onChanged,
  onClose,
}: PasswordChangeDialogProps) {
  const t = getMessages(lang);
  const s = t.settings;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [shown, setShown] = useState(HIDDEN);
  /**
   * The current password field stays read-only until it is focused. Browsers ignore
   * `autocomplete="off"` on password fields but never fill a read-only one when the page opens.
   */
  const [currentArmed, setCurrentArmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  /** The refused current password, written under the fields in the dialog itself. */
  const [checkError, setCheckError] = useState<string | null>(null);

  const mismatch = confirm !== "" && next !== confirm;
  const canSubmit = current !== "" && next !== "" && next === confirm && !saving && !locked;

  async function submit() {
    if (!canSubmit) return;
    setSaving(true);
    setFailure(null);
    setCheckError(null);
    try {
      await api.changePassword(current, next);
      onChanged?.();
      onClose();
    } catch (e) {
      const message = passwordCheckMessage(e, lang);
      if (message !== null) {
        setCheckError(message);
        const seconds = passwordLockSeconds(e);
        if (seconds !== null) onLocked?.(seconds);
      } else {
        setFailure(describeFailure(e, s.passwordChangeFailed, lang));
      }
    } finally {
      setSaving(false);
    }
  }

  function onEnter(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !isImeComposing(e)) {
      e.preventDefault();
      void submit();
    }
  }

  function field(
    name: FieldName,
    id: string,
    label: string,
    value: string,
    setValue: (value: string) => void,
    extra: {
      autoComplete: string;
      maxLength?: number;
      describedBy?: string;
      invalid?: boolean;
      /** What stands under the field: its rule, or what is wrong with it. */
      below?: ReactNode;
      /** Read-only until focused, and marked so password managers leave it alone. */
      noAutofill?: boolean;
    }
  ) {
    const visible = shown[name];
    const toggleLabel = visible ? s.passwordHide(label) : s.passwordShow(label);
    const Icon = visible ? EyeOffIcon : EyeIcon;
    return (
      <Field data-invalid={extra.invalid || undefined}>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <InputGroup>
          <InputGroupInput
            id={id}
            type={visible ? "text" : "password"}
            autoComplete={extra.autoComplete}
            readOnly={extra.noAutofill ? !currentArmed : undefined}
            onFocus={extra.noAutofill ? () => setCurrentArmed(true) : undefined}
            data-1p-ignore={extra.noAutofill || undefined}
            data-lpignore={extra.noAutofill ? "true" : undefined}
            data-bwignore={extra.noAutofill || undefined}
            data-form-type={extra.noAutofill ? "other" : undefined}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={extra.maxLength}
            aria-describedby={extra.describedBy}
            aria-invalid={extra.invalid || undefined}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (name === "current") setCheckError(null);
            }}
            onKeyDown={onEnter}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-xs"
              onClick={() => setShown((prev) => ({ ...prev, [name]: !prev[name] }))}
              aria-label={toggleLabel}
              aria-pressed={visible}
              aria-controls={id}
              title={toggleLabel}
            >
              <Icon aria-hidden="true" />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        {extra.below}
      </Field>
    );
  }

  return (
    <ConsoleDialog
      title={t.account.passwordDialogTitle}
      failure={failure}
      onDismissFailure={() => setFailure(null)}
      busy={saving}
      lang={lang}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t.common.cancel}
          </Button>
          <BusyButton
            onClick={() => void submit()}
            disabled={!canSubmit}
            busy={saving}
            busyText={t.common.processing}
            variant="default"
          >
            {s.passwordSubmit}
          </BusyButton>
        </>
      }
    >
      <Alert role="note">
        <TriangleAlertIcon aria-hidden="true" />
        <AlertDescription>{t.account.passwordSessionsEndNote}</AlertDescription>
      </Alert>
      <FieldGroup className="gap-4">
        {field("current", "password-current", s.passwordCurrentLabel, current, setCurrent, {
          autoComplete: "off",
          noAutofill: true,
          invalid: checkError !== null,
        })}
        {field("next", "password-new", s.passwordNewLabel, next, setNext, {
          autoComplete: "new-password",
          maxLength: 128,
          describedBy: "password-policy",
          below: <FieldDescription id="password-policy">{s.passwordPolicyHelp}</FieldDescription>,
        })}
        {field("confirm", "password-confirm", s.passwordConfirmLabel, confirm, setConfirm, {
          autoComplete: "new-password",
          maxLength: 128,
          describedBy: mismatch ? "password-mismatch" : undefined,
          invalid: mismatch,
          // Not an alert: it comes and goes while the password is typed.
          below: mismatch && (
            <FieldError id="password-mismatch" role={undefined}>
              {s.passwordMismatch}
            </FieldError>
          ),
        })}
        {checkError && <FieldError>{checkError}</FieldError>}
      </FieldGroup>
    </ConsoleDialog>
  );
}
