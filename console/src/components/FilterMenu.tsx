import type { ReactNode } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/cn";

export interface FilterMenuOption<T extends string> {
  value: T;
  /** Plain text, shown on the button once chosen. */
  label: string;
  /** How the option reads in the menu, e.g. with its status icon. Defaults to `label`. */
  content?: ReactNode;
}

interface FilterMenuProps<T extends string> {
  /**
   * What the filter narrows, shown before the chosen value: `처리: 전체`. A setting whose row
   * already names it leaves this out, and the button shows the value alone.
   */
  label?: string;
  /** Accessible name of the menu; without `label`, it also names the button. */
  menuLabel: string;
  value: T;
  options: FilterMenuOption<T>[];
  onChange: (value: T) => void;
  /**
   * Whether a value other than the first reads stronger, as a narrowed list does. A setting
   * that is merely chosen turns this off.
   */
  emphasizeChange?: boolean;
  /** A field of an entry form rather than a toolbar filter: the button is `secondary`. */
  inForm?: boolean;
  /** The side the menu lines up with; `right` for a button at the right edge of a row. */
  align?: "left" | "right";
  /** Shows the value without letting it change, for a read-only view. */
  disabled?: boolean;
  /** The button's id, for the label of a form field. */
  id?: string;
  /** What explains the field, by id. */
  describedBy?: string;
  invalid?: boolean;
  /** As wide as its field, like the inputs around it. */
  fullWidth?: boolean;
}

/** A button showing the current value of a filter or a field; it opens a menu of the values to pick one. */
export function FilterMenu<T extends string>({
  label,
  menuLabel,
  value,
  options,
  onChange,
  emphasizeChange = true,
  inForm = false,
  align = "left",
  disabled = false,
  id,
  describedBy,
  invalid = false,
  fullWidth = false,
}: FilterMenuProps<T>) {
  const chosen = options.find((o) => o.value === value) ?? options[0];
  const active = !inForm && emphasizeChange && value !== options[0]?.value;

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        id={id}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        aria-label={label ? undefined : `${menuLabel}: ${chosen?.label ?? ""}`}
        render={
          <Button
            variant={inForm ? "secondary" : "outline"}
            className={cn("font-normal", active && "bg-muted", fullWidth && "w-full justify-between")}
          />
        }
      >
        {label && <span className="text-muted-foreground">{label}:</span>}
        <span className="font-medium">{chosen?.label}</span>
        <ChevronDownIcon
          data-icon="inline-end"
          className="text-muted-foreground"
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        aria-label={menuLabel}
        // The trigger would name the menu otherwise.
        aria-labelledby={undefined}
        align={align === "right" ? "end" : "start"}
        className={cn("w-auto min-w-48", fullWidth && "min-w-(--anchor-width)")}
      >
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(next as T)}>
          {options.map((option) => (
            <DropdownMenuRadioItem
              key={option.value || "ALL"}
              value={option.value}
              closeOnClick
              // A `secondary` badge has the same grey face as the item under the pointer.
              className="focus:[&_[data-variant=secondary]]:bg-background"
            >
              {option.content ?? option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
