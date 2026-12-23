import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ContactRevealResponse } from "../lib/api-client";
import { describeFailure, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { BusyButton } from "./BusyButton";

interface ContactRowsProps {
  /** Hidden values from the server (`j***@corp.example.com`, `***-****-5678`); `null` when absent. */
  emailMasked?: string | null;
  phoneMasked?: string | null;
  /** Asks the server for the full values; the server records the view in the audit log. */
  reveal: () => Promise<ContactRevealResponse>;
  lang?: ConsoleLanguage;
  onError: (failure: Failure) => void;
  /** Class of the `dt` labels, to match the list the rows sit in. */
  labelClassName: string;
  /** Prefix of the value cells' test IDs (`<prefix>-email`, `<prefix>-phone`). */
  testIdPrefix?: string;
}

/**
 * The email and phone rows of a detail list (ADR-0026). The server sends them masked; `연락처 보기`
 * fetches the full values through the audited reveal endpoint and keeps them only in this
 * component's state until `가리기` or unmount. Give it a `key` per target so another selection
 * starts masked, never showing the previous target's values for even one render. Plain text.
 */
export function ContactRows({
  emailMasked,
  phoneMasked,
  reveal,
  lang = "ko",
  onError,
  labelClassName,
  testIdPrefix,
}: ContactRowsProps) {
  const t = getMessages(lang);
  const [revealed, setRevealed] = useState<ContactRevealResponse | null>(null);
  const [busy, setBusy] = useState(false);

  const hasAny = Boolean(emailMasked || phoneMasked);

  async function show() {
    setBusy(true);
    try {
      const full = await reveal();
      setRevealed(full);
    } catch (e) {
      onError(describeFailure(e, t.common.contactRevealFailed, lang));
    } finally {
      setBusy(false);
    }
  }

  const email = revealed ? revealed.email : emailMasked;
  const phone = revealed ? revealed.phone : phoneMasked;
  const valueClass = "break-all";
  return (
    <>
      <dt className={labelClassName}>{t.users.emailLabel}</dt>
      <dd data-testid={testIdPrefix && `${testIdPrefix}-email`} className={valueClass}>
        {email ?? "-"}
      </dd>
      <dt className={labelClassName}>{t.users.phoneLabel}</dt>
      <dd data-testid={testIdPrefix && `${testIdPrefix}-phone`} className={valueClass}>
        {phone ?? "-"}
      </dd>
      {hasAny && (
        <dd className="col-start-2 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {revealed ? (
            <Button variant="outline" size="xs" onClick={() => setRevealed(null)}>
              <EyeOff data-icon="inline-start" aria-hidden="true" />
              {t.common.contactHide}
            </Button>
          ) : (
            <BusyButton
              busy={busy}
              busyText={t.common.processing}
              disabled={busy}
              onClick={() => void show()}
              variant="outline"
              size="xs"
            >
              {!busy && <Eye data-icon="inline-start" aria-hidden="true" />}
              {t.common.contactReveal}
            </BusyButton>
          )}
          <span className="text-xs text-muted-foreground">{t.common.contactRevealNote}</span>
        </dd>
      )}
    </>
  );
}
