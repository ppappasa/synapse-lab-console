import { SegmentedControl } from "./SegmentedControl";

/** The language control of the open pages and the login screen. */
export function LanguageSwitch<L extends string>({
  value,
  onChange,
  label,
  options,
}: {
  value: L;
  onChange: (next: L) => void;
  label: string;
  options: readonly { value: L; label: string }[];
}) {
  return (
    <SegmentedControl
      value={value}
      onChange={onChange}
      label={label}
      options={options}
      segmentWidth="w-[72px]"
    />
  );
}

/** The two languages every screen offers, each named in its own language. */
export const LANGUAGE_OPTIONS = [
  { value: "ko", label: "한국어" },
  { value: "en", label: "English" },
] as const;
