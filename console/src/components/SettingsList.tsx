import type { ComponentProps, ReactNode } from "react";
import { Card } from "@/components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { cn } from "@/lib/cn";

/** A group of settings under a small heading. */
export function SettingsSection({
  id,
  title,
  description,
  action,
  children,
}: {
  /** The heading's id, which names the section. */
  id: string;
  title: string;
  description?: ReactNode;
  /** A control for the whole group, at the right end of the heading. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className={cn("flex items-center justify-between gap-4", action && "min-h-8")}>
        <h3 id={id} className="text-sm font-medium">
          {title}
        </h3>
        {action}
      </div>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
      {children}
    </section>
  );
}

/**
 * The card the rows of a settings page sit in, with a line between them. It does not cut what
 * reaches out of it, such as the list under a search box.
 */
export function SettingsCard({ className, ...props }: ComponentProps<typeof Card>) {
  return <Card className={cn("gap-0 divide-y overflow-visible py-0", className)} {...props} />;
}

/** One setting: its name and what it does on the left, its control on the right. */
export function SettingsRow({
  label,
  help,
  labelId,
  htmlFor,
  invalid = false,
  children,
}: {
  label: ReactNode;
  help?: ReactNode;
  /** For a control that takes its name from the label by `aria-labelledby`. */
  labelId?: string;
  /** For a native input. */
  htmlFor?: string;
  /** The value cannot be used: the help says what can, in red. */
  invalid?: boolean;
  children: ReactNode;
}) {
  return (
    <Field
      orientation="horizontal"
      className="gap-4 px-4 py-3.5 has-[>[data-slot=field-content]]:items-center"
    >
      <FieldContent>
        {htmlFor ? (
          <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel>
        ) : (
          <FieldTitle id={labelId}>{label}</FieldTitle>
        )}
        {help && (
          <FieldDescription className={invalid ? "text-destructive" : undefined}>
            {help}
          </FieldDescription>
        )}
      </FieldContent>
      {children}
    </Field>
  );
}
