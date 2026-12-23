import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/** What an area shows when it has nothing: `EmptyTitle`, then `EmptyDescription`. */
export function Empty({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-1.5 px-6 py-10 text-center text-balance",
        className
      )}
    >
      {children}
    </div>
  );
}

export function EmptyTitle({ children }: { children: ReactNode }) {
  return <p className="text-[16px] font-semibold text-[var(--text-primary)]">{children}</p>;
}

export function EmptyDescription({ children }: { children: ReactNode }) {
  return <p className="text-[13px] text-[var(--text-secondary)]">{children}</p>;
}
