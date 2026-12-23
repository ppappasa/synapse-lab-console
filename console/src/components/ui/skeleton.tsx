import { cn } from "../../lib/cn";

/** A grey face standing in for content on its way. It does not move. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("rounded-[var(--radius-md)] bg-[var(--surface-hover)]", className)}
    />
  );
}
