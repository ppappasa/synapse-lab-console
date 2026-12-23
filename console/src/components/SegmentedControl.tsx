import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/cn";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  /** Shown but not choosable. Say why in text beside the control and name it in `describedBy`. */
  disabled?: boolean;
  describedBy?: string;
}

/**
 * A short fixed set of values drawn side by side, the chosen one on a grey face. Every segment has
 * one fixed width (`segmentWidth`). The chosen value is the caller's: pressing a segment only
 * reports it, and pressing the chosen one again does nothing.
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  label,
  options,
  segmentWidth,
  disabled = false,
}: {
  value: T;
  onChange: (next: T) => void;
  label: string;
  options: readonly SegmentOption<T>[];
  segmentWidth: string;
  disabled?: boolean;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      variant="outline"
      spacing={0}
      value={[value]}
      onValueChange={(next) => {
        const chosen = next[0] as T | undefined;
        if (chosen !== undefined) onChange(chosen);
      }}
      className="shrink-0"
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          aria-describedby={option.describedBy}
          disabled={disabled || option.disabled}
          className={cn(segmentWidth, "aria-[pressed=false]:text-muted-foreground")}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
