import type { ReactNode } from "react";
import { CircleHelpIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";

export interface InfoTipProps {
  /** Text of the button, after the question mark, for example "필터 동작". */
  label: string;
  /** Heading of the card. Defaults to `label`. */
  title?: string;
  /** Plain text content of the card. */
  children: ReactNode;
  /** Which edge of the card lines up with the button: `end` grows leftwards, `start` rightwards. */
  align?: "start" | "end";
}

/**
 * A "? label" button that opens an explanation card below itself when pressed, and closes it when
 * pressed again, on Escape, or on a click elsewhere. The console uses it for every explanation of
 * a control, so they all look and behave the same.
 */
export function InfoTip({ label, title, children, align = "end" }: InfoTipProps) {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="sm" />}>
        <CircleHelpIcon data-icon="inline-start" aria-hidden="true" />
        {label}
      </PopoverTrigger>
      <PopoverContent align={align} className="w-max max-w-90 gap-1.5 p-4">
        <PopoverTitle>{title ?? label}</PopoverTitle>
        <PopoverDescription render={<div />}>{children}</PopoverDescription>
      </PopoverContent>
    </Popover>
  );
}
