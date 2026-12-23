import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { isImeComposing } from "../lib/ime";
import {
  isValidRetentionDays,
  MAX_RETENTION_DAYS,
  type RetentionDayField,
  type RetentionPolicy,
} from "../lib/retention";
import { SettingsCard, SettingsRow, SettingsSection } from "./SettingsList";
import { ToggleSwitch } from "./ToggleSwitch";

export interface RetentionSettingsProps {
  /** A period is `NaN` while its field is empty. */
  values: RetentionPolicy;
  lang?: ConsoleLanguage;
  onToggle: (enabled: boolean) => void;
  onDaysChange: (field: RetentionDayField, days: number) => void;
  /** The administrator finished typing a period. */
  onDaysCommit: (field: RetentionDayField) => void;
}

interface DaysRowProps {
  field: RetentionDayField;
  label: string;
  help: string;
  suffix: string;
  days: number;
  disabled?: boolean;
  onChange: (days: number) => void;
  onCommit: () => void;
}

function DaysRow({ field, label, help, suffix, days, disabled, onChange, onCommit }: DaysRowProps) {
  const invalid = !isValidRetentionDays(days);
  const id = `settings-${field}`;
  return (
    <SettingsRow htmlFor={id} label={label} help={help} invalid={invalid}>
      <InputGroup className="w-32 shrink-0">
        <InputGroupInput
          id={id}
          type="number"
          min={1}
          max={MAX_RETENTION_DAYS}
          disabled={disabled}
          aria-invalid={invalid}
          value={Number.isNaN(days) ? "" : days}
          onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !isImeComposing(e)) onCommit();
          }}
          onBlur={(e) => {
            // Switching windows keeps the field focused; a half-typed period must wait.
            if (document.activeElement !== e.currentTarget) onCommit();
          }}
          className="text-right tabular-nums"
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText aria-hidden="true">{suffix}</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
    </SettingsRow>
  );
}

export function RetentionSettings({
  values,
  lang = "ko",
  onToggle,
  onDaysChange,
  onDaysCommit,
}: RetentionSettingsProps) {
  const t = getMessages(lang).retention;
  const days = (field: RetentionDayField, label: string, help: string, suffix: string, disabled = false) => (
    <DaysRow
      field={field}
      label={label}
      help={help}
      suffix={suffix}
      days={values[field]}
      disabled={disabled}
      onChange={(next) => onDaysChange(field, next)}
      onCommit={() => onDaysCommit(field)}
    />
  );
  return (
    <div className="flex flex-col gap-6">
      <SettingsSection id="retention-approvals-heading" title={t.approvalsTitle}>
        <SettingsCard>
          <SettingsRow
            labelId="settings-auto-delete-label"
            label={t.autoDeleteLabel}
            help={t.autoDeleteHelp}
          >
            <ToggleSwitch
              checked={values.autoDeleteEnabled}
              labelledBy="settings-auto-delete-label"
              onChange={onToggle}
            />
          </SettingsRow>
          {days(
            "userApprovalRetentionDays",
            t.userApprovalLabel,
            t.userApprovalHelp,
            t.daysSuffix,
            !values.autoDeleteEnabled
          )}
          {days(
            "skillApprovalRetentionDays",
            t.skillApprovalLabel,
            t.skillApprovalHelp,
            t.daysSuffix,
            !values.autoDeleteEnabled
          )}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection
        id="retention-notifications-heading"
        title={t.notificationsTitle}
        description={t.notificationsHelp}
      >
        <SettingsCard>
          {days("readNotificationRetentionDays", t.readLabel, t.readHelp, t.afterDaysSuffix)}
          {days("unreadNotificationRetentionDays", t.unreadLabel, t.unreadHelp, t.afterDaysSuffix)}
        </SettingsCard>
      </SettingsSection>
    </div>
  );
}
