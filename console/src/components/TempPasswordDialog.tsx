import { KeyRoundIcon } from "lucide-react";
import type { AdminPasswordResetResponse } from "../lib/api-client";
import { formatDateTime } from "../lib/datetime";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { OneTimeValueDialog } from "./OneTimeValueDialog";

export interface TempPasswordDialogProps {
  loginId: string;
  issued: AdminPasswordResetResponse;
  lang?: ConsoleLanguage;
  onClose: () => void;
}

/** The one-time reveal of a temporary password. */
export function TempPasswordDialog({
  loginId,
  issued,
  lang = "ko",
  onClose,
}: TempPasswordDialogProps) {
  const t = getMessages(lang);
  return (
    <OneTimeValueDialog
      icon={<KeyRoundIcon className="size-4 shrink-0" aria-hidden="true" />}
      title={t.tempPassword.title}
      description={t.tempPassword.description(loginId)}
      value={issued.temporaryPassword}
      note={t.tempPassword.onceOnly(formatDateTime(issued.expiresAt))}
      closeLabel={t.common.close}
      lang={lang}
      onClose={onClose}
    />
  );
}
