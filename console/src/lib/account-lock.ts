import type { AdminUserDetailResponse } from "./api-client";

/** Whether failed sign-ins have locked the account at this moment. */
export function isDetailLocked(detail: AdminUserDetailResponse): boolean {
  if (!detail.lockedUntil) return false;
  const until = Date.parse(detail.lockedUntil);
  return Number.isNaN(until) ? true : until > Date.now();
}
