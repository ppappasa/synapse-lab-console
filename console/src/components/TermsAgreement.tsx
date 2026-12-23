import { useId, useState } from "react";
import { Eye, FileText, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";

export interface TermsAgreementProps {
  /** Terms version of the latest agreement; absent for an account that never signed up. */
  version?: string | null;
  /** The text as the user agreed to it; absent when no copy was kept. */
  text?: string | null;
  lang?: ConsoleLanguage;
}

/**
 * The terms agreement row of a user detail list (`<dl>` grid of two columns): the agreed version
 * and a view button that opens the agreed text below the row, on the sheet background. Render it
 * with `key` set to the user's ID so that the text closes when another user is shown.
 */
export function TermsAgreement({ version, text, lang = "ko" }: TermsAgreementProps) {
  const t = getMessages(lang);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const label = "text-muted-foreground";

  if (!version) {
    return (
      <>
        <dt className={label}>{t.terms.label}</dt>
        <dd>-</dd>
      </>
    );
  }

  return (
    <>
      <dt className={label}>{t.terms.label}</dt>
      <dd className="flex min-w-0 items-center gap-2">
        <span data-testid="terms-version" className="min-w-0 break-all">
          {version}
        </span>
        <Button
          variant="outline"
          size="xs"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={t.terms.viewAria(version)}
        >
          <Eye data-icon="inline-start" aria-hidden="true" />
          <span>{t.terms.view}</span>
        </Button>
      </dd>
      {open && (
        <dd
          id={panelId}
          data-testid="terms-text"
          className="col-span-2 mt-1 overflow-hidden rounded-lg border"
        >
          <div className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
            <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
              <FileText
                className="size-3.5 shrink-0 text-muted-foreground"
                strokeWidth={2.1}
                aria-hidden="true"
              />
              <span className="break-all">{t.terms.heading(version)}</span>
            </div>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setOpen(false)}
              aria-label={t.terms.closeAria}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
          {text ? (
            <p className="max-h-72 overflow-auto whitespace-pre-wrap break-words p-3 text-sm leading-relaxed">
              {text}
            </p>
          ) : (
            <p className="p-3 text-sm text-muted-foreground">{t.terms.notKept}</p>
          )}
        </dd>
      )}
    </>
  );
}
