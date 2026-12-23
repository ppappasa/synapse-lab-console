import { useRef, type ReactNode, type RefObject } from "react";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import type { Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { FailureBanner } from "./FailureBanner";

interface ConsoleDialogProps {
  title: ReactNode;
  description?: ReactNode;
  /** The buttons at the bottom right. */
  footer: ReactNode;
  children?: ReactNode;
  /**
   * What the dialog's own request failed on. It is told in the dialog, since the page behind is
   * blurred and hidden from screen readers while the dialog is open.
   */
  failure?: Failure | null;
  onDismissFailure?: () => void;
  /** Holds the dialog open while its request is on its way. */
  busy?: boolean;
  /**
   * Keeps Escape from closing it, for a dialog whose contents cannot be had again. The X and its
   * buttons still do.
   */
  keepOnEscape?: boolean;
  lang?: ConsoleLanguage;
  /** What has the focus on opening; the dialog itself when left out. */
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
  onClose: () => void;
}

/** The dialog every popup of the console is made of. It is open for as long as it is rendered. */
export function ConsoleDialog({
  title,
  description,
  footer,
  children,
  failure,
  onDismissFailure,
  busy = false,
  keepOnEscape = false,
  lang = "ko",
  initialFocus,
  className,
  onClose,
}: ConsoleDialogProps) {
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open
      // A press outside must not throw away what is being written.
      disablePointerDismissal
      onOpenChange={(open, details) => {
        if (open || busy) return;
        // Escape while composing Hangul ends the composition, not the dialog.
        const event = details.event;
        if (event instanceof KeyboardEvent && (event.isComposing || event.keyCode === 229)) return;
        if (keepOnEscape && details.reason === "escape-key") return;
        onClose();
      }}
    >
      <DialogContent
        ref={popup}
        showCloseButton={false}
        initialFocus={initialFocus ?? popup}
        className={cn("max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-md", className)}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-8 leading-snug">{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <DialogClose
          aria-label={getMessages(lang).common.close}
          disabled={busy}
          render={<Button variant="ghost" size="icon-sm" className="absolute top-2 right-2" />}
        >
          <XIcon aria-hidden="true" />
        </DialogClose>
        {children}
        {failure && (
          <FailureBanner
            failure={failure}
            lang={lang}
            onClose={() => onDismissFailure?.()}
          />
        )}
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
