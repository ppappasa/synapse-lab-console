import { useRef, useState, type ReactNode } from "react";
import { ClipboardCopyIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ConsoleDialog } from "./ConsoleDialog";

interface OneTimeValueDialogProps {
  icon: ReactNode;
  title: string;
  description: string;
  value: string;
  /** Says that the value cannot be shown again. */
  note: string;
  closeLabel: string;
  lang?: ConsoleLanguage;
  onClose: () => void;
}

/**
 * Shows a value the server hands over once. It is held in memory only, and Escape does not close
 * the dialog, since a stray key would lose the value for good.
 */
export function OneTimeValueDialog({
  icon,
  title,
  description,
  value,
  note,
  closeLabel,
  lang = "ko",
  onClose,
}: OneTimeValueDialogProps) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const t = getMessages(lang);

  async function copy() {
    try {
      // `clipboard` is missing outside a secure context, such as plain HTTP on an intranet.
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <ConsoleDialog
      title={
        <>
          {icon}
          {title}
        </>
      }
      description={description}
      keepOnEscape
      lang={lang}
      initialFocus={copyButton}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {closeLabel}
          </Button>
          <Button ref={copyButton} onClick={() => void copy()}>
            <ClipboardCopyIcon data-icon="inline-start" aria-hidden="true" />
            {t.common.copy}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        <code className="rounded-lg border bg-muted px-3 py-2 font-mono text-sm break-all select-all">
          {value}
        </code>
        <p className="text-muted-foreground">{note}</p>
        <p aria-live="polite" className="min-h-5">
          {copied === null ? "" : copied ? t.tempPassword.copied : t.tempPassword.copyFailed}
        </p>
      </div>
    </ConsoleDialog>
  );
}
