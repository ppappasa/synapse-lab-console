import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/cn";

/** Controls that belong together, named by a `FieldLegend`. */
export function FieldSet({ children }: { children: ReactNode }) {
  return <fieldset className="flex min-w-0 flex-col gap-2 text-[13px]">{children}</fieldset>;
}

export function FieldLegend({ children }: { children: ReactNode }) {
  return (
    <legend className="mb-2.5 text-[14px] font-semibold text-[var(--text-primary)]">{children}</legend>
  );
}

export function Field({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={cn("flex items-center gap-2", className)} />;
}

export function FieldDescription({ children }: { children: ReactNode }) {
  return <p className="text-[12px] text-[var(--text-muted)]">{children}</p>;
}
