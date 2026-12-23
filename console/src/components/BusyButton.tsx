import type { ButtonHTMLAttributes, ComponentProps } from "react";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface BusyButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Whether this button's own request is on its way. Locking it is up to `disabled`. */
  busy: boolean;
  /** Read out after the label while busy, since the circle says nothing to a screen reader. */
  busyText: string;
  /** The look of shadcn/ui's `Button`. Without it the button is bare, for the screens not yet moved. */
  variant?: ComponentProps<typeof Button>["variant"];
  size?: ComponentProps<typeof Button>["size"];
}

/**
 * A button that shows a turning circle in front of its unchanged label while its request runs. With
 * reduced motion the circle is shown without turning.
 */
export function BusyButton({
  busy,
  busyText,
  variant,
  size,
  children,
  ...button
}: BusyButtonProps) {
  const label = busy ? (
    // The negative margins take the circle's room out of the padding, so the button keeps its size.
    <span className="-mx-2 inline-flex items-center justify-center gap-1 whitespace-nowrap align-top">
      <LoaderCircle
        data-testid="busy-circle"
        className="size-3 shrink-0 animate-spin motion-reduce:animate-none"
        strokeWidth={2.4}
        aria-hidden="true"
      />
      <span>{children}</span>
      <span className="sr-only">, {busyText}</span>
    </span>
  ) : (
    children
  );
  if (variant) {
    return (
      <Button variant={variant} size={size} aria-busy={busy || undefined} {...button}>
        {label}
      </Button>
    );
  }
  return (
    <button type="button" aria-busy={busy || undefined} {...button}>
      {label}
    </button>
  );
}
