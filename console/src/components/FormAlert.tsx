import { OctagonAlertIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";

/** What a form's own request failed on, above its button. */
export function FormAlert({ children }: { children: string }) {
  return (
    <Alert variant="destructive">
      <OctagonAlertIcon aria-hidden="true" />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}
