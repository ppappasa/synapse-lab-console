import { OctagonAlert, X } from "lucide-react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";

export interface FailureBannerProps {
  failure: Failure;
  lang?: ConsoleLanguage;
  onClose: () => void;
}

/** What failed, then why and what to do. It stays until the administrator closes it. */
export function FailureBanner({ failure, lang = "ko", onClose }: FailureBannerProps) {
  return (
    <Alert variant="destructive" className="pr-10">
      <OctagonAlert aria-hidden="true" />
      <AlertTitle className="break-words">{failure.title}</AlertTitle>
      {failure.details.length > 0 && (
        <AlertDescription className="break-words">
          {failure.details.map((line, index) => (
            <div key={index}>{line}</div>
          ))}
        </AlertDescription>
      )}
      <AlertAction className="top-1.5">
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={onClose}
          aria-label={getMessages(lang).common.dismissNotice}
        >
          <X aria-hidden="true" />
        </Button>
      </AlertAction>
    </Alert>
  );
}
