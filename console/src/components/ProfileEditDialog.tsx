import { useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type {
  AdminAccountResponse,
  AdminAccountUpdateRequest,
  AdminApiClient,
} from "../lib/api-client";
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

export interface ProfileEditDialogProps {
  api: AdminApiClient;
  account: AdminAccountResponse;
  lang?: ConsoleLanguage;
  /** The password checks are locked (ADR-0033): saving is off until the lock ends. */
  locked?: boolean;
  /** A refusal said the checks are locked for this many seconds. */
  onLocked?: (seconds: number) => void;
  /** The server confirmed the change and answered with the account as it now stands. */
  onSaved: (account: AdminAccountResponse) => void;
  onClose: () => void;
}

/**
 * The account holder edits their own name, email, phone number and department in a dialog
 * (issues #62 and #74). The current password is the last field and is typed by hand each time,
 * like the password change: it stays read-only until focused and is marked for password managers
 * to skip, so an unattended console cannot be used to change the details. The dialog closes only
 * once the server confirmed the change; a refusal keeps it open with what was typed. Cancel, the X
 * and Escape close it without sending anything, and none of them works while the request runs.
 */
export function ProfileEditDialog({
  api,
  account,
  lang = "ko",
  locked = false,
  onLocked,
  onSaved,
  onClose,
}: ProfileEditDialogProps) {
  const t = getMessages(lang);
  const a = t.account;
  const [name, setName] = useState(account.name);
  const [email, setEmail] = useState(account.email ?? "");
  const [phone, setPhone] = useState(account.phone ?? "");
  const [department, setDepartment] = useState(account.department ?? "");
  const [password, setPassword] = useState("");
  const [passwordArmed, setPasswordArmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  /** The refused current password, written under the fields in the dialog itself. */
  const [checkError, setCheckError] = useState<string | null>(null);

  const changes: Pick<AdminAccountUpdateRequest, "name" | "email" | "phone" | "department"> = {};
  if (name.trim() !== account.name) changes.name = name.trim();
  if (email.trim() !== (account.email ?? "")) changes.email = email.trim();
  if (phone.trim() !== (account.phone ?? "")) changes.phone = phone.trim();
  // A blank department is sent as a change that clears it; the other three cannot be blank.
  if (department.trim() !== (account.department ?? "")) changes.department = department.trim();
  const blank = name.trim() === "" || email.trim() === "" || phone.trim() === "";
  const canSave =
    !saving && !locked && !blank && password !== "" && Object.keys(changes).length > 0;

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setFailure(null);
    setCheckError(null);
    try {
      const res = await api.updateAccount({ currentPassword: password, ...changes });
      onSaved(res);
    } catch (e) {
      const message = passwordCheckMessage(e, lang);
      if (message !== null) {
        setCheckError(message);
        const seconds = passwordLockSeconds(e);
        if (seconds !== null) onLocked?.(seconds);
      } else {
        setFailure(describeFailure(e, a.profileSaveFailed, lang));
      }
      setSaving(false);
    }
  }

  function onEnter(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !isImeComposing(e)) {
      e.preventDefault();
      void save();
    }
  }

  function field(
    id: string,
    label: string,
    value: string,
    setValue: (v: string) => void,
    maxLength: number,
    inputMode?: "email" | "tel"
  ) {
    return (
      <Field>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <Input
          id={id}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onEnter}
          disabled={saving}
          autoComplete="off"
          inputMode={inputMode}
          maxLength={maxLength}
          spellCheck={false}
        />
      </Field>
    );
  }

  return (
    <ConsoleDialog
      title={a.profileEdit}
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
            onClick={() => void save()}
            disabled={!canSave}
            busy={saving}
            busyText={t.common.processing}
            variant="default"
          >
            {a.profileSave}
          </BusyButton>
        </>
      }
    >
      <FieldGroup className="gap-4">
        {field("profile-name", a.nameLabel, name, setName, 100)}
        {field("profile-email", a.emailLabel, email, setEmail, 254, "email")}
        {field("profile-phone", a.phoneLabel, phone, setPhone, 40, "tel")}
        {field("profile-department", a.departmentLabel, department, setDepartment, 100)}
        <Field data-invalid={checkError ? true : undefined}>
          <FieldLabel htmlFor="profile-password">{t.settings.passwordCurrentLabel}</FieldLabel>
          <Input
            id="profile-password"
            type="password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setCheckError(null);
            }}
            onKeyDown={onEnter}
            onFocus={() => setPasswordArmed(true)}
            readOnly={!passwordArmed}
            disabled={saving}
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
            data-bwignore
            data-form-type="other"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={128}
            aria-invalid={checkError ? true : undefined}
            aria-describedby="profile-password-help"
          />
          <FieldDescription id="profile-password-help">{a.profileEditPasswordHelp}</FieldDescription>
          {checkError && <FieldError>{checkError}</FieldError>}
        </Field>
      </FieldGroup>
    </ConsoleDialog>
  );
}
