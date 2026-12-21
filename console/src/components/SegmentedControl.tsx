export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  /** Shown but not choosable. Say why in text beside the control and name it in `describedBy`. */
  disabled?: boolean;
  describedBy?: string;
}

/**
 * A short fixed set of values drawn side by side, the chosen one on a grey face. Every segment has
 * one fixed width (`segmentWidth`), so bold on the chosen one cannot resize the control. The chosen
 * value is the caller's: pressing a segment only reports it.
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
    <div
      role="group"
      aria-label={label}
      className="flex w-fit shrink-0 gap-0.5 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-sheet)] p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          aria-describedby={option.describedBy}
          disabled={disabled || option.disabled}
          onClick={() => onChange(option.value)}
          className={`${segmentWidth} rounded-[calc(var(--radius-md)-2px)] py-1 text-center text-[12px] disabled:cursor-default ${
            value === option.value
              ? "bg-[var(--surface-hover)] font-bold text-[var(--text-primary)]"
              : "font-medium text-[var(--text-muted)] enabled:hover:text-[var(--text-primary)] disabled:opacity-40"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
