import type { ContactRevealResponse, SignupApplicationDto } from "../lib/api-client";
import type { Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ContactRows } from "./ContactRows";
import { Timestamp } from "./Timestamp";

interface SignupApplicationFactsProps {
  application: SignupApplicationDto;
  lang?: ConsoleLanguage;
  /**
   * Inside a timeline step, which already shows when it was sent. Outlined on the detail panel's
   * own background.
   */
  compact?: boolean;
  /** Fetches this submission's full contact details (audited). Without it they stay masked. */
  revealContact?: (requestId: string) => Promise<ContactRevealResponse>;
  onError?: (failure: Failure) => void;
}

/** What the applicant sent with one signup or resubmission, rendered as plain text. */
export function SignupApplicationFacts({
  application,
  lang = "ko",
  compact = false,
  revealContact,
  onError,
}: SignupApplicationFactsProps) {
  const t = getMessages(lang);
  const label = "text-muted-foreground";
  return (
    <dl
      data-testid="signup-application"
      className={`grid grid-cols-[72px_minmax(0,1fr)] gap-x-2 gap-y-1 text-sm ${
        compact
          ? "mt-1.5 rounded-lg border px-2.5 py-2"
          : ""
      }`}
    >
      {!compact && (
        <>
          <dt className={label}>{t.history.submittedAtLabel}</dt>
          <dd className="tabular-nums">
            <Timestamp value={application.submittedAt} />
          </dd>
        </>
      )}
      <dt className={label}>{t.history.nameLabel}</dt>
      <dd className="break-words">{application.name}</dd>
      <dt className={label}>{t.history.departmentLabel}</dt>
      <dd className="break-words">{application.department ?? "-"}</dd>
      {application.requestedGroupName && (
        <>
          <dt className={label}>{t.pending.requestedGroupLabel}</dt>
          <dd className="break-words">
            {application.requestedGroupName}
          </dd>
        </>
      )}
      {/* Masked until an audited reveal; submissions from before they were collected have none (ADR-0026). */}
      {revealContact && onError ? (
        <ContactRows
          key={application.requestId}
          emailMasked={application.emailMasked}
          phoneMasked={application.phoneMasked}
          reveal={() => revealContact(application.requestId)}
          lang={lang}
          onError={onError}
          labelClassName={label}
        />
      ) : (
        <>
          <dt className={label}>{t.history.emailLabel}</dt>
          <dd className="break-all">{application.emailMasked ?? "-"}</dd>
          <dt className={label}>{t.history.phoneLabel}</dt>
          <dd className="break-all">{application.phoneMasked ?? "-"}</dd>
        </>
      )}
      <dt className={label}>{t.history.purposeLabel}</dt>
      <dd className="whitespace-pre-wrap break-words">
        {application.purpose || "-"}
      </dd>
    </dl>
  );
}
