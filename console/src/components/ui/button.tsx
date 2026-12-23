import type { ButtonHTMLAttributes } from "react";
import { cn } from "../../lib/cn";

/*
 * The parts in this folder follow shadcn/ui's names and composition, hand-built on the console's own
 * tokens: the library itself is not installed (DESIGN.md §6, decision 3).
 */
const VARIANTS = {
  outline: "btn-outline",
  confirm: "btn-confirm",
  destructiveOutline: "btn-danger",
  destructive: "btn-danger-solid",
} as const;

const SIZES = {
  default: "rounded-[var(--radius-md)] px-4 py-2 text-[12.5px] font-semibold",
  sm: "rounded-[var(--radius-md)] px-2.5 py-1 text-[12px] font-semibold",
  xs: "rounded-[var(--radius-sm)] px-2 py-0.5 text-[11.5px] font-medium [&_svg]:size-3",
} as const;

export type ButtonVariant = keyof typeof VARIANTS;
type ButtonSize = keyof typeof SIZES;

/** The classes of a button, for the parts that are not a plain `Button`, such as `BusyButton`. */
export function buttonVariants({
  variant = "outline",
  size = "default",
}: { variant?: ButtonVariant; size?: ButtonSize } = {}): string {
  return cn(
    "inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap disabled:opacity-40",
    VARIANTS[variant],
    SIZES[size]
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({ variant, size, className, ...props }: ButtonProps) {
  return <button type="button" {...props} className={cn(buttonVariants({ variant, size }), className)} />;
}
