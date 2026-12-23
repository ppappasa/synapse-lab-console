import type { ComponentProps } from "react";
import type { Badge } from "@/components/ui/badge";

/**
 * What a badge's look means (ADR-0064): `secondary` is new or positive, `outline` a change, a wait or
 * plain information, `destructive` a removal, a refusal or a security warning.
 */
export type BadgeVariant = NonNullable<ComponentProps<typeof Badge>["variant"]>;

/**
 * An audit entry's result: `secondary` when it succeeded, `outline` when the server refused or cut it
 * off on purpose (denied, revoked), `destructive` for every other result.
 */
export function auditResultVariant(result: string): BadgeVariant {
  const normalized = result.trim().toUpperCase();
  if (normalized === "SUCCESS" || normalized === "OK") return "secondary";
  if (normalized === "DENIED" || normalized === "REVOKED") return "outline";
  return "destructive";
}
