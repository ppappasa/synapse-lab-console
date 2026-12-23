import type { ReactNode } from "react";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/cn";

/** The top of a list screen: its name, what it is for, and its counts and main button at the right. */
export function ScreenHeader({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 border-b px-6 py-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        <p className="mt-0.5 max-w-[68ch] text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">{children}</div>
    </div>
  );
}

export interface LedgerColumn {
  label: string;
  /** A width, for a list that sets its own. */
  className?: string;
}

/**
 * The table of a list screen, inside `.ledger-scroll`. It is shadcn/ui's table without its own
 * scrolling wrapper, which would keep the header from staying at the top of the pane.
 */
export function LedgerTable({
  columns,
  empty,
  children,
}: {
  columns: LedgerColumn[];
  /** Shown in place of the rows when there are none. */
  empty?: string | false;
  children: ReactNode;
}) {
  return (
    <table className="w-full border-collapse text-sm">
      <TableHeader className="sticky top-0 z-10 bg-background">
        <TableRow className="hover:bg-transparent">
          {columns.map((column) => (
            <TableHead key={column.label} className={cn("px-3 first:pl-4 last:pr-4", column.className)}>
              {column.label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {empty ? (
          <TableRow className="hover:bg-transparent">
            <TableCell
              colSpan={columns.length}
              className="px-4 py-10 text-center text-muted-foreground"
            >
              {empty}
            </TableCell>
          </TableRow>
        ) : (
          children
        )}
      </TableBody>
    </table>
  );
}

/** One row. With `onSelect` a press opens its detail, and the open one keeps a grey face. */
export function LedgerRow({
  selected,
  onSelect,
  children,
}: {
  selected?: boolean;
  onSelect?: () => void;
  children: ReactNode;
}) {
  return (
    <TableRow
      onClick={onSelect}
      aria-selected={selected}
      className={cn(
        "h-11",
        onSelect && "cursor-pointer",
        selected && "ledger-row-selected hover:bg-muted"
      )}
    >
      {children}
    </TableRow>
  );
}

/** A cell of a `LedgerRow`. */
export function LedgerCell({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <TableCell className={cn("px-3 first:pl-4 last:pr-4", className)}>{children}</TableCell>;
}

/** The label and value grid of a detail pane; `ContactRows` and `TermsAgreement` fit in it. */
export const DETAIL_FACTS = "grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm";
