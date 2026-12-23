import { useId, useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/cn";
import { periodRange, type Period, type PeriodPreset } from "../lib/datetime";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";

const PRESETS: PeriodPreset[] = ["all", "today", "7d", "30d", "90d"];

interface PeriodFilterProps {
  /** What the period applies to, shown before the value: `신청 기간: 전체`. */
  label: string;
  /** Accessible name of the popup. */
  menuLabel: string;
  value: Period;
  /** The period the screen starts with; the button reads stronger once it differs. */
  initial: Period;
  onChange: (period: Period) => void;
  lang?: ConsoleLanguage;
}

/**
 * The history period as one toolbar button. A preset applies at once; picked days apply only
 * with `적용`, so the list is not reloaded while a date is being typed.
 */
export function PeriodFilter({
  label,
  menuLabel,
  value,
  initial,
  onChange,
  lang = "ko",
}: PeriodFilterProps) {
  const t = getMessages(lang);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ from: "", to: "" });
  const presetRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();

  const presetLabel = (preset: PeriodPreset) =>
    preset === "all"
      ? t.common.periodAll
      : preset === "today"
        ? t.common.periodToday
        : t.common.periodLastDays(Number.parseInt(preset, 10));

  const shown =
    value.kind === "custom"
      ? `${value.from}${value.from || value.to ? " ~ " : ""}${value.to}`.trim()
      : presetLabel(value.kind);

  function choose(period: Period) {
    onChange(period);
    setOpen(false);
  }

  const misordered = Boolean(draft.from && draft.to && draft.from > draft.to);
  const canApply = Boolean(draft.from || draft.to) && !misordered;

  function onPresetKey(e: React.KeyboardEvent<HTMLDivElement>) {
    const items = presetRefs.current.filter(Boolean) as HTMLButtonElement[];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = at + (e.key === "ArrowDown" ? 1 : -1);
      items[(next + items.length) % items.length]?.focus();
    }
  }

  const isInitial =
    value.kind === initial.kind &&
    (value.kind !== "custom" ||
      (initial.kind === "custom" && value.from === initial.from && value.to === initial.to));

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // Picked days start from what is shown now, so a preset is easy to adjust.
        if (next) setDraft(periodRange(value));
        setOpen(next);
      }}
    >
      <PopoverTrigger
        render={<Button variant="outline" className={cn("font-normal", !isInitial && "bg-muted")} />}
      >
        <span className="text-muted-foreground">{label}:</span>
        <span className="font-medium tabular-nums">{shown}</span>
        <ChevronDownIcon
          data-icon="inline-end"
          className="text-muted-foreground"
          aria-hidden="true"
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={menuLabel}
        className="w-64 gap-2 p-1"
        initialFocus={() =>
          presetRefs.current[Math.max(0, value.kind === "custom" ? 0 : PRESETS.indexOf(value.kind))]
        }
      >
        <div
          role="group"
          aria-label={t.common.periodPresetsAria}
          onKeyDown={onPresetKey}
          className="flex flex-col"
        >
          {PRESETS.map((preset, index) => {
            const checked = value.kind === preset;
            return (
              <Button
                key={preset}
                ref={(el: HTMLElement | null) => {
                  presetRefs.current[index] = el as HTMLButtonElement | null;
                }}
                variant="ghost"
                size="sm"
                aria-pressed={checked}
                onClick={() => choose({ kind: preset })}
                className="justify-between px-1.5 font-normal"
              >
                {presetLabel(preset)}
                {checked && <CheckIcon data-icon="inline-end" aria-hidden="true" />}
              </Button>
            );
          })}
        </div>
        <Separator />
        <form
          className="px-1.5 pb-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (canApply) choose({ kind: "custom", from: draft.from, to: draft.to });
          }}
        >
          <FieldGroup className="gap-2">
            <div className="flex items-center justify-between font-medium">
              {t.common.periodCustom}
              {value.kind === "custom" && <CheckIcon className="size-4" aria-hidden="true" />}
            </div>
            <Field orientation="horizontal" data-invalid={misordered || undefined}>
              <FieldLabel htmlFor={`${id}-from`} className="font-normal">
                {t.common.periodFrom}
              </FieldLabel>
              <Input
                id={`${id}-from`}
                type="date"
                value={draft.from}
                max={draft.to || undefined}
                aria-invalid={misordered || undefined}
                onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
                className="w-40"
              />
            </Field>
            <Field orientation="horizontal" data-invalid={misordered || undefined}>
              <FieldLabel htmlFor={`${id}-to`} className="font-normal">
                {t.common.periodTo}
              </FieldLabel>
              <Input
                id={`${id}-to`}
                type="date"
                value={draft.to}
                min={draft.from || undefined}
                aria-invalid={misordered || undefined}
                onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
                className="w-40"
              />
            </Field>
            {misordered && (
              // Said politely: the date is still being typed.
              <FieldError role="status">{t.common.periodOrderError}</FieldError>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setDraft({ from: "", to: "" })}>
                {t.common.periodClear}
              </Button>
              <Button type="submit" size="sm" disabled={!canApply}>
                {t.common.periodApply}
              </Button>
            </div>
          </FieldGroup>
        </form>
      </PopoverContent>
    </Popover>
  );
}
