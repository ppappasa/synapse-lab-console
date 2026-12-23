import { Badge } from "@/components/ui/badge";

export interface SummaryPillMetric {
  label: string;
  value: string | number;
  tone?: "primary" | "muted" | "danger";
}

const VALUE_TONE_CLASS: Record<NonNullable<SummaryPillMetric["tone"]>, string> = {
  primary: "text-foreground",
  muted: "text-muted-foreground",
  danger: "text-destructive",
};

/**
 * Compact header KPI capsule shared by Groups, Users, and Skills screens (Proposal C).
 */
export function HeaderSummaryPill({
  testId,
  items,
}: {
  testId: string;
  items: SummaryPillMetric[];
}) {
  return (
    <div
      data-testid={testId}
      className="tabular-nums inline-flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1 text-sm text-muted-foreground"
    >
      {items.map((item, idx) => (
        <span key={item.label} className="inline-flex items-center gap-2">
          {idx > 0 && (
            <span aria-hidden="true">
              ·
            </span>
          )}
          <span>
            {item.label}{" "}
            <strong
              className={`font-medium ${VALUE_TONE_CLASS[item.tone ?? "primary"]}`}
            >
              {item.value}
            </strong>
          </span>
        </span>
      ))}
    </div>
  );
}

/**
 * Slim full-width conditional alert strip under the page header, shown only when counts > 0.
 * Uses `-mt-px border-y` so both its top and bottom borders stay sharp above `ListToolbar`.
 */
export function ConditionalStatusBanner({
  testId,
  tone,
  badge,
  message,
}: {
  testId: string;
  tone: "warn" | "danger";
  badge: string;
  message: string;
}) {
  const isDanger = tone === "danger";
  const barClass = isDanger
    ? "border-destructive/20 bg-destructive/5"
    : "border-border bg-muted";

  return (
    <div
      data-testid={testId}
      className={`tabular-nums -mt-px flex flex-wrap items-center gap-2 border-y px-6 py-2 text-sm text-foreground ${barClass}`}
    >
      <Badge variant={isDanger ? "destructive" : "outline"} className={isDanger ? undefined : "bg-background"}>
        <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
        {badge}
      </Badge>
      <span>{message}</span>
    </div>
  );
}
