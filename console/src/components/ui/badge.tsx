import type { HTMLAttributes } from "react";
import { cn } from "../../lib/cn";
import { DANGER_CHIP, MUTED_CHIP, OK_CHIP, OUTLINE_CHIP, WARN_CHIP } from "../chips";

const VARIANTS = {
  ok: OK_CHIP,
  warn: WARN_CHIP,
  danger: DANGER_CHIP,
  muted: MUTED_CHIP,
  outline: OUTLINE_CHIP,
} as const;

export type BadgeVariant = keyof typeof VARIANTS;

/** A pill (ADR-0038): green positive, orange needs a look, red negative, the rest information. */
export function Badge({
  variant,
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { variant: BadgeVariant }) {
  return <span {...props} className={cn(VARIANTS[variant], "[&_svg]:size-3", className)} />;
}
