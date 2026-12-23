import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/cn";

const VARIANTS = {
  info: "border-[var(--status-info)] bg-[var(--status-info-soft)] [&>svg]:text-[var(--status-info)]",
  warning:
    "border-[var(--status-warn)] bg-[var(--status-warn-soft)] [&>svg]:text-[var(--status-warn)]",
  destructive:
    "border-[var(--status-danger)] bg-[var(--status-danger-soft)] [&>svg]:text-[var(--status-danger)]",
  muted:
    "border-[var(--border-default)] bg-[var(--surface-subtle)] [&>svg]:text-[var(--text-muted)]",
} as const;

/**
 * A callout inside a page: an optional icon, then an `AlertTitle` and an `AlertDescription`. It is a
 * note by default; the `alert` role stays with failures (`FailureBanner`).
 */
export function Alert({
  variant = "muted",
  icon,
  children,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { variant?: keyof typeof VARIANTS; icon?: ReactNode }) {
  return (
    <div
      role="note"
      {...props}
      className={cn(
        "flex items-start gap-2 rounded-[var(--radius-md)] border px-3 py-2.5 text-[12.5px] leading-relaxed text-[var(--text-primary)]",
        "[&>svg]:mt-[3px] [&>svg]:size-3.5 [&>svg]:shrink-0",
        VARIANTS[variant],
        className
      )}
    >
      {icon}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function AlertTitle({ children }: { children: ReactNode }) {
  return <div className="font-semibold">{children}</div>;
}

export function AlertDescription({ children }: { children: ReactNode }) {
  return <div className="break-words">{children}</div>;
}
