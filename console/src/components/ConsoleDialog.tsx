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
import { getMessages, type ConsoleLanguage } from "../lib/i18n";

interface ConsoleDialogProps {
  title: ReactNode;
  description?: ReactNode;
  /** The buttons at the bottom right. */
  footer: ReactNode;
  children?: ReactNode;
  /** Holds the dialog open while its request is on its way. */
  busy?: boolean;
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
  busy = false,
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
        onClose();
      }}
    >
      <DialogContent
        ref={popup}
        showCloseButton={false}
        initialFocus={initialFocus ?? popup}
        className={cn("sm:max-w-md", className)}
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
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
