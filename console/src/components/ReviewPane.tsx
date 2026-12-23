import { useId, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { Skeleton } from "./ui/skeleton";

interface ReviewPaneProps {
  /** The kind of the request, as in the list, and what else its state calls for. */
  badges: ReactNode;
  title: ReactNode;
  /** The title is an identifier, such as a skill's name. */
  mono?: boolean;
  /** Under the title: a login ID. */
  sub?: ReactNode;
  /** What the request says in the requester's own words. */
  summary?: ReactNode;
  /** `Alert`s: what to weigh before deciding. */
  alerts?: ReactNode;
  /** `Fact`s, two to a row. */
  facts?: ReactNode;
  /** The changes and the scope, one `ReviewSection` each. */
  children?: ReactNode;
  /** The decision buttons. */
  actions: ReactNode;
  /** Why the decision is held back, beside the buttons. */
  actionsNote?: ReactNode;
}

/**
 * The review side of an approval screen (DESIGN.md §5.1). Every request reads in the same order:
 * summary, warnings, facts, changes, scope. Its name stays at the top and the decision at the
 * bottom while the rest scrolls, so what is being decided is always in view.
 */
export function ReviewPane({
  badges,
  title,
  mono = false,
  sub,
  summary,
  alerts,
  facts,
  children,
  actions,
  actionsNote,
}: ReviewPaneProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header
        data-testid="inspector-header"
        className="review-gutter shrink-0 border-b border-[var(--border-default)] py-4"
      >
        <div className="flex flex-wrap items-center gap-1.5">{badges}</div>
        <h2
          className={cn(
            "mt-1.5 text-[20px] font-bold leading-[1.3] tracking-[-0.02em] text-[var(--text-primary)]",
            mono ? "break-all font-mono" : "break-words"
          )}
        >
          {title}
        </h2>
        {sub && <p className="font-mono text-[12.5px] text-[var(--text-muted)]">{sub}</p>}
      </header>
      <div data-testid="inspector-body" className="review-gutter min-h-0 flex-1 overflow-auto py-6">
        <div className="flex max-w-[780px] flex-col gap-7">
          {summary && <div className="flex flex-col gap-4">{summary}</div>}
          {alerts && <div className="flex flex-col gap-2 empty:hidden">{alerts}</div>}
          {facts && (
            <dl className="review-facts border-y border-[var(--border-default)] py-3.5 text-[13px]">
              {facts}
            </dl>
          )}
          {children}
        </div>
      </div>
      <footer
        data-testid="inspector-footer"
        className="review-gutter flex shrink-0 flex-col gap-2.5 border-t border-[var(--border-default)] py-3.5"
      >
        {actionsNote}
        <div className="flex flex-wrap gap-2">{actions}</div>
      </footer>
    </div>
  );
}

/** One fact of a review. `wide` takes the whole row, for text that may run long. */
export function Fact({
  label,
  wide = false,
  className,
  testId,
  children,
}: {
  label: string;
  wide?: boolean;
  className?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("review-fact", wide && "col-span-full")}>
      <dt className="text-[var(--text-muted)]">{label}</dt>
      <dd
        data-testid={testId}
        className={cn("min-w-0 break-words text-[var(--text-primary)]", className)}
      >
        {children}
      </dd>
    </div>
  );
}

/** What somebody wrote, kept as typed and drawn as plain text. */
export const WRITTEN = "whitespace-pre-wrap text-left";

/** A person as `이름 (아이디)`; with no name, the login ID alone. */
export function PersonName({ name, loginId }: { name?: string | null; loginId?: string | null }) {
  if (!loginId) return <>{name || "-"}</>;
  if (!name) return <span className="font-mono">{loginId}</span>;
  return (
    <>
      <span>{name}</span>{" "}
      <span className="font-mono font-normal text-[var(--text-muted)]">
        (<span>{loginId}</span>)
      </span>
    </>
  );
}

/** One labelled text of the summary. */
export function SummaryText({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-[12px] text-[var(--text-muted)]">{label}</div>
      <p className="mt-0.5 whitespace-pre-wrap break-words text-[14.5px] leading-[1.6] text-[var(--text-primary)]">
        {children}
      </p>
    </div>
  );
}

/** A part of the review under its own heading. */
export function ReviewSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h3 id={id} className="text-[14px] font-semibold text-[var(--text-primary)]">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** The shape of a review while its request loads. */
export function ReviewSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="review-gutter flex flex-1 flex-col gap-3 py-5">
      <Skeleton className="h-5 w-14" />
      <Skeleton className="h-7 w-64" />
      <Skeleton className="mt-6 h-24 max-w-[780px]" />
    </div>
  );
}
