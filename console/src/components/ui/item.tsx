import type { ComponentProps, HTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/cn";

/** A list of `Item`s. */
export function ItemGroup({ className, ...props }: HTMLAttributes<HTMLUListElement>) {
  return <ul {...props} className={cn("flex flex-col", className)} />;
}

export function Item({ className, ...props }: ComponentProps<"li">) {
  return <li {...props} className={cn("flex items-center", className)} />;
}

/** The icon tile in front of an item. Neutral: the shape tells the type, never the colour. */
export function ItemMedia({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="mt-0.5 grid size-[30px] shrink-0 place-items-center rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-sheet)] text-[var(--text-secondary)] [&_svg]:size-4"
    >
      {children}
    </span>
  );
}

export function ItemContent({ children }: { children: ReactNode }) {
  return <span className="flex min-w-0 flex-1 flex-col gap-0.5">{children}</span>;
}

export function ItemTitle({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      {...props}
      className={cn("block truncate text-[13.5px] font-semibold text-[var(--text-primary)]", className)}
    />
  );
}

export function ItemDescription({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      {...props}
      className={cn("block truncate text-[12.5px] text-[var(--text-secondary)]", className)}
    />
  );
}

/** One line of pills and the time. Badges that may shrink give way before the ones that may not. */
export function ItemFooter({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      {...props}
      className={cn(
        "mt-1 flex min-w-0 items-center gap-1.5 overflow-hidden text-[12px] text-[var(--text-muted)]",
        className
      )}
    />
  );
}
