import {
  Ban,
  CheckCircle2,
  Clock,
  Lock,
  OctagonAlert,
  RotateCcw,
  Smartphone,
  Trash2,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type {
  ApiApprovalAction,
  ApiApprovalTargetType,
  ApiSkillVersionStatus,
  ApiUserStatus,
} from "../lib/api-client";
import {
  approvalActionLabel,
  skillVersionStatusLabel,
  userStatusLabel,
  type ConsoleLanguage,
} from "../lib/i18n";
import { cn } from "../lib/cn";
import type { BadgeVariant } from "./badge-variant";

const ICON_CLASS = "size-3.5 shrink-0";

/** An icon beside plain text: grey, or red with the text when the state is a negative one. */
function StatusIcon({ Icon, negative = false }: { Icon: LucideIcon; negative?: boolean }) {
  return (
    <Icon
      className={cn(ICON_CLASS, negative ? "text-destructive" : "text-muted-foreground")}
      strokeWidth={2.1}
      aria-hidden="true"
    />
  );
}

const USER_STATUS_ICON: Record<string, LucideIcon> = {
  ACTIVE: CheckCircle2,
  PENDING: Clock,
};

function userStatusVariant(status: ApiUserStatus | string, locked?: boolean): BadgeVariant {
  if (locked) return "destructive";
  switch (status) {
    case "ACTIVE":
      return "secondary";
    case "REVOKED":
    case "REJECTED":
      return "destructive";
    default:
      return "outline";
  }
}

export function UserStatusInline({
  status,
  locked,
  lang = "ko",
  badge = false,
}: {
  status: ApiUserStatus | string;
  locked?: boolean;
  lang?: ConsoleLanguage;
  /** Draw the status as a badge (detail panel headers) instead of plain text. */
  badge?: boolean;
}) {
  const label = userStatusLabel(status, locked, lang);
  const variant = userStatusVariant(status, locked);
  const Icon = locked ? Lock : (USER_STATUS_ICON[status] ?? Ban);
  if (badge) {
    return (
      <Badge variant={variant}>
        <Icon strokeWidth={2.1} aria-hidden="true" />
        <span>{label}</span>
      </Badge>
    );
  }
  const negative = variant === "destructive";
  return (
    <span className={cn("inline-flex items-center gap-1.5", negative && "text-destructive")}>
      <StatusIcon Icon={Icon} negative={negative} />
      <span>{label}</span>
    </span>
  );
}

export function SkillBundleIcon({
  status,
  blockedVersionCount,
}: {
  status: string;
  blockedVersionCount: number;
}) {
  if (status === "DISABLED" || status === "DELETED") return <StatusIcon Icon={Ban} />;
  if (blockedVersionCount > 0) return <StatusIcon Icon={OctagonAlert} negative />;
  return <StatusIcon Icon={Lock} />;
}

/** Red marks a negative decision (a rejection, revocation or block) and nothing else (ADR-0064). */
const APPROVAL_ACTION_STYLE: Record<ApiApprovalAction, { Icon: LucideIcon; negative?: true }> = {
  REQUESTED: { Icon: Clock },
  RESUBMITTED: { Icon: Clock },
  CREATED: { Icon: CheckCircle2 },
  APPROVED: { Icon: CheckCircle2 },
  REINSTATED: { Icon: RotateCcw },
  REJECTED: { Icon: Ban, negative: true },
  REVOKED: { Icon: Ban, negative: true },
  DELETED: { Icon: Trash2 },
  BLOCKED: { Icon: OctagonAlert, negative: true },
  UNBLOCKED: { Icon: RotateCcw },
  WITHDRAWN: { Icon: Undo2 },
  OWNER_DELETED: { Icon: Trash2 },
  AUTO_REJECTED: { Icon: Ban, negative: true },
  DELETE_REQUESTED: { Icon: Clock },
  DELETE_REQUEST_REJECTED: { Icon: Ban, negative: true },
  DELETE_REQUEST_WITHDRAWN: { Icon: Undo2 },
  SKILL_ACCESS_REVOKED: { Icon: OctagonAlert, negative: true },
  SKILL_ACCESS_GRANTED: { Icon: RotateCcw },
  DISABLED: { Icon: Ban, negative: true },
  ENABLED: { Icon: RotateCcw },
  AUTO_DEACTIVATED: { Icon: Ban, negative: true },
  REACTIVATION_REQUESTED: { Icon: Clock },
  REACTIVATION_REJECTED: { Icon: Ban, negative: true },
  DEVICE_RESET_REQUESTED: { Icon: Clock },
  DEVICE_RESET_APPROVED: { Icon: RotateCcw },
  DEVICE_RESET_REJECTED: { Icon: Ban, negative: true },
  DEVICE_REGISTERED: { Icon: Smartphone },
  DEVICE_RELEASED: { Icon: Smartphone },
  DEVICE_RESET_DIRECT: { Icon: RotateCcw },
  DEVICE_RESET_WITHDRAWN: { Icon: Undo2 },
  PASSWORD_RECOVERY_REQUESTED: { Icon: Clock },
  PASSWORD_RECOVERY_APPROVED: { Icon: RotateCcw },
  PASSWORD_RECOVERY_REJECTED: { Icon: Ban, negative: true },
  LOGIN_ID_RECOVERY_REQUESTED: { Icon: Clock },
  LOGIN_ID_RECOVERY_APPROVED: { Icon: RotateCcw },
  LOGIN_ID_RECOVERY_REJECTED: { Icon: Ban, negative: true },
};

const SKILL_VERSION_ICON: Record<ApiSkillVersionStatus, LucideIcon> = {
  PENDING: Clock,
  ACTIVE: CheckCircle2,
  REJECTED: Ban,
  WITHDRAWN: Undo2,
  BLOCKED: OctagonAlert,
};

const SKILL_VERSION_BADGE: Record<ApiSkillVersionStatus, BadgeVariant> = {
  PENDING: "outline",
  ACTIVE: "secondary",
  REJECTED: "destructive",
  WITHDRAWN: "outline",
  BLOCKED: "destructive",
};

export function SkillVersionStatusInline({
  status,
  lang = "ko",
  badge = false,
}: {
  status: ApiSkillVersionStatus;
  lang?: ConsoleLanguage;
  /** Draw the status as a badge (detail panel headers) instead of plain text. */
  badge?: boolean;
}) {
  const Icon = SKILL_VERSION_ICON[status];
  const variant = SKILL_VERSION_BADGE[status];
  const label = skillVersionStatusLabel(status, lang);
  if (badge) {
    return (
      <Badge variant={variant}>
        <Icon strokeWidth={2.1} aria-hidden="true" />
        <span>{label}</span>
      </Badge>
    );
  }
  const negative = variant === "destructive";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap",
        negative && "text-destructive"
      )}
    >
      <StatusIcon Icon={Icon} negative={negative} />
      <span>{label}</span>
    </span>
  );
}

/**
 * Whether a decision is a negative one (a rejection, revocation or block). The flow timeline
 * colors only these; every other step keeps the plain text color.
 */
export function approvalActionNegative(action: ApiApprovalAction): boolean {
  return APPROVAL_ACTION_STYLE[action].negative === true;
}

export function ApprovalActionInline({
  action,
  targetType,
  lang = "ko",
}: {
  action: ApiApprovalAction;
  targetType?: ApiApprovalTargetType;
  lang?: ConsoleLanguage;
}) {
  const { Icon, negative } = APPROVAL_ACTION_STYLE[action];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap align-middle",
        negative && "text-destructive"
      )}
    >
      <StatusIcon Icon={Icon} negative={negative} />
      <span>{approvalActionLabel(action, lang, targetType)}</span>
    </span>
  );
}
