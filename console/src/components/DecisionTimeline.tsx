import type {
  ApprovalHistoryDetailResponse,
  ApprovalProfileChange,
  ContactRevealResponse,
} from "../lib/api-client";
import { Badge } from "@/components/ui/badge";
import type { Failure } from "../lib/admin-errors";
import { approvalActionLabel, getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActorName } from "./ActorName";
import { approvalActionNegative } from "./StatusIndicator";
import { SignupApplicationFacts } from "./SignupApplicationFacts";
import { Timestamp } from "./Timestamp";

export interface DecisionTimelineProps {
  entries: ApprovalHistoryDetailResponse["entries"];
  /**
   * Changes to the account's own details (ADR-0034), shown among the steps by time. They are not
   * decisions: a plain label, the changed field names and who changed them, never the values.
   */
  profileChanges?: ApprovalProfileChange[];
  /** The entry whose ledger row is selected, if any. */
  currentId?: string;
  targetType?: ApprovalHistoryDetailResponse["targetType"];
  lang?: ConsoleLanguage;
  /**
   * Earlier steps exist but are folded away: the first dot gets a short stub of the line above
   * it, so the collapsed flow reads as the end of a longer one.
   */
  continuesAbove?: boolean;
  /**
   * Shows each request step's submission (ADR-0016). Off in the user and skill detail panels,
   * which already show the current values above the flow and would grow with every step.
   */
  showApplications?: boolean;
  /** Reveals a submission's contact details (audited, ADR-0026); without it they stay masked. */
  revealContact?: (requestId: string) => Promise<ContactRevealResponse>;
  onError?: (failure: Failure) => void;
}

/**
 * A target's flow as a vertical time line, oldest first. Every dot is the same quiet gray on a
 * light line (issue #63 follow-up). The result written next to it is in the plain text color, and
 * red only for a negative one (rejection, revocation, block).
 */
export function DecisionTimeline({
  entries: decisions,
  profileChanges = [],
  currentId,
  targetType,
  lang = "ko",
  continuesAbove = false,
  showApplications = true,
  revealContact,
  onError,
}: DecisionTimelineProps) {
  const t = getMessages(lang);
  const rows = mergeByTime(decisions, profileChanges);
  const fieldNames = t.account.detail.fields;
  return (
    <ol>
      {rows.map((row, index) => {
        if (row.kind === "profile") {
          const change = row.change;
          return (
            <li key={change.id} className="relative pb-3 pl-6 last:pb-0">
              {continuesAbove && index === 0 && (
                <span
                  data-testid="timeline-continues"
                  aria-hidden="true"
                  className="absolute -top-2 left-1.5 h-[21px] w-0.5 bg-border"
                />
              )}
              {index < rows.length - 1 && (
                <span
                  aria-hidden="true"
                  className="absolute -bottom-[13px] left-1.5 top-[13px] w-0.5 bg-border"
                />
              )}
              <span
                data-testid="timeline-dot"
                aria-hidden="true"
                className="absolute left-[3px] top-[9px] h-2 w-2 rounded-full bg-ring"
              />
              <div className="rounded-md px-2 py-1">
                <div className="flex items-center gap-1.5 leading-[18px]">
                  <span className="text-sm font-medium text-foreground">
                    {t.history.profileChangeLabel}
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  <div>
                    <Timestamp value={change.createdAt} />
                  </div>
                  <div data-testid="timeline-actor" className="break-all">
                    <ActorName
                      actorLoginId={change.actorLoginId}
                      actorName={change.actorName}
                      lang={lang}
                    />
                  </div>
                </div>
                <p className="mt-1 text-sm text-foreground">
                  <span className="text-muted-foreground">{t.history.profileChangeFields} </span>
                  {change.fields.map((field) => fieldNames[field]).join(", ")}
                </p>
              </div>
            </li>
          );
        }
        const entry = row.entry;
        const current = currentId !== undefined && entry.id === currentId;
        const tone = approvalActionNegative(entry.action)
          ? "text-destructive"
          : "text-foreground";
        return (
          <li
            key={entry.id}
            aria-current={current ? "true" : undefined}
            className="relative pb-3 pl-6 last:pb-0"
          >
            {continuesAbove && index === 0 && (
              // Ends at this dot's center like the full line and starts above the list; same color.
              <span
                data-testid="timeline-continues"
                aria-hidden="true"
                className="absolute -top-2 left-1.5 h-[21px] w-0.5 bg-border"
              />
            )}
            {index < rows.length - 1 && (
              // Runs from this dot's center to the next one's.
              <span
                aria-hidden="true"
                className="absolute -bottom-[13px] left-1.5 top-[13px] w-0.5 bg-border"
              />
            )}
            <span
              data-testid="timeline-dot"
              aria-hidden="true"
              className="absolute left-[3px] top-[9px] h-2 w-2 rounded-full bg-ring"
            />
            <div
              className={`rounded-md px-2 py-1 ${
                current ? "bg-muted" : ""
              }`}
            >
              <div className="flex items-center gap-1.5 leading-[18px]">
                <span className={`text-sm font-medium ${tone}`}>
                  {approvalActionLabel(entry.action, lang, targetType)}
                </span>
                {current && (
                  // Neutral on purpose: an accent color here reads like one of the status colors.
                  <Badge variant="outline" className="bg-background">
                    {t.history.selectedMarker}
                  </Badge>
                )}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                <div>
                  <Timestamp value={entry.createdAt} />
                </div>
                {entry.versionId && (
                  <div className="break-all">
                    {t.history.versionLabel} <span className="font-mono">{entry.versionId}</span>
                  </div>
                )}
                {/* Who decided, as `name(loginId)` without a label. */}
                <div data-testid="timeline-actor" className="break-all">
                  <ActorName
                    actorLoginId={entry.actorLoginId}
                    actorName={entry.actorName}
                    automatic={entry.action === "AUTO_REJECTED"}
                    lang={lang}
                  />
                </div>
              </div>
              {entry.reason && (
                <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">
                  {entry.reason}
                </p>
              )}
              {showApplications && entry.application && entry.application.requestId === entry.id && (
                // Shown on the request step only; the decision after it is about the same one.
                <SignupApplicationFacts
                  application={entry.application}
                  lang={lang}
                  compact
                  revealContact={revealContact}
                  onError={onError}
                />
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

type Row =
  | { kind: "decision"; at: string; entry: ApprovalHistoryDetailResponse["entries"][number] }
  | { kind: "profile"; at: string; change: ApprovalProfileChange };

/** Decisions and detail changes in time order; at the same second a decision comes first. */
function mergeByTime(
  decisions: ApprovalHistoryDetailResponse["entries"],
  changes: ApprovalProfileChange[]
): Row[] {
  const rows: Row[] = decisions.map((entry) => ({ kind: "decision", at: entry.createdAt, entry }));
  for (const change of changes) {
    // After the last row that is not later than it, so the order within each list is kept.
    let at = rows.length;
    while (at > 0 && rows[at - 1].at > change.createdAt) at -= 1;
    rows.splice(at, 0, { kind: "profile", at: change.createdAt, change });
  }
  return rows;
}
