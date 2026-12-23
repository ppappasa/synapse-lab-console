import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/cn";

export function Card({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <section
      {...props}
      className={cn(
        "overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-sheet)]",
        className
      )}
    />
  );
}

export function CardHeader({ children }: { children: ReactNode }) {
  return (
    <header className="flex flex-col gap-0.5 border-b border-[var(--border-default)] bg-[var(--surface-subtle)] px-3 py-2">
      {children}
    </header>
  );
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h4
      {...props}
      className={cn("break-all text-[12.5px] font-semibold text-[var(--text-primary)]", className)}
    />
  );
}

export function CardDescription({ children }: { children: ReactNode }) {
  return (
    <p className="whitespace-pre-wrap break-words text-[12px] text-[var(--text-muted)]">{children}</p>
  );
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={cn("px-3 py-1", className)} />;
}
