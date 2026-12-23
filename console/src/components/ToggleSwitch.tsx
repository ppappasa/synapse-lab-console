import { Switch } from "@/components/ui/switch";

export interface ToggleSwitchProps {
  checked: boolean;
  disabled?: boolean;
  labelledBy?: string;
  ariaLabel?: string;
  onChange: (next: boolean) => void;
}

/** Turns a setting on or off. What it shows is the caller's; pressing it only reports the wish. */
export function ToggleSwitch({
  checked,
  disabled = false,
  labelledBy,
  ariaLabel,
  onChange,
}: ToggleSwitchProps) {
  return (
    <Switch
      nativeButton
      render={<button type="button" />}
      checked={checked}
      disabled={disabled}
      aria-labelledby={labelledBy}
      aria-label={ariaLabel}
      onCheckedChange={(next) => onChange(next)}
    />
  );
}
