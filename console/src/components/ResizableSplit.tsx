import type { ReactNode } from "react";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { useRememberedWidth } from "./useRememberedWidth";

interface ResizableSplitProps {
  left: ReactNode;
  right: ReactNode;
  /** Whether a row is chosen. Until one is, the list takes the whole width and no detail shows. */
  open: boolean;
  /** The detail's close button: clears the choice so the list grows back. */
  onClose: () => void;
  /** Accessible name of the close button. */
  closeLabel: string;
  storageKey: string;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  maxRatio?: number;
  ariaLabel?: string;
  resizeTitle?: string;
}

/** Shared inspector bounds matching the Skills detail pane (`480px` default, `340–780px`, `0.62` max ratio). */
export const WIDE_INSPECTOR_SIZE = {
  defaultWidth: 480,
  minWidth: 340,
  maxWidth: 780,
  maxRatio: 0.62,
} as const;

/**
 * A list with the detail of its chosen row beside it. The detail opens only once a row is
 * chosen, sliding in from the right, and closes from its X button; its width is changed with
 * shadcn/ui's `Resizable` handle (drag or arrow keys, double-click for the default).
 */
export function ResizableSplit({
  left,
  right,
  open,
  onClose,
  closeLabel,
  storageKey,
  defaultWidth = 330,
  minWidth = 280,
  maxWidth = 540,
  maxRatio = 0.48,
  ariaLabel = "상세 패널 너비 조절",
  resizeTitle = "드래그하여 너비 조절 (더블클릭 시 기본값 복원)",
}: ResizableSplitProps) {
  const detail = useRememberedWidth(storageKey, "split-detail", defaultWidth);

  return (
    <ResizablePanelGroup
      elementRef={detail.groupRef}
      onLayoutChanged={detail.onLayoutChanged}
      className="min-h-0 flex-1"
    >
      {/* The list's smallest share is what holds the detail to `maxRatio` of the width. */}
      <ResizablePanel
        id="split-list"
        minSize={`${Math.round((1 - maxRatio) * 100)}%`}
        className="flex min-h-0 min-w-0 flex-col *:min-h-0 *:flex-1"
      >
        {left}
      </ResizablePanel>
      {open && (
        <>
          <ResizableHandle
            aria-label={ariaLabel}
            title={resizeTitle}
            disableDoubleClick
            onDoubleClick={detail.reset}
          />
          <ResizablePanel
            id="split-detail"
            panelRef={detail.panelRef}
            defaultSize={detail.width}
            minSize={minWidth}
            maxSize={maxWidth}
            groupResizeBehavior="preserve-pixel-size"
            className="flex min-h-0 min-w-0 flex-col"
          >
            <div data-testid="inspector" className="inspector-enter relative flex min-h-0 min-w-0 flex-1 flex-col">
              {right}
              {/* Over the detail's corner rather than in a row of its own, so the detail keeps its layout. */}
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onClose}
                aria-label={closeLabel}
                title={closeLabel}
                className="absolute top-3 right-3 z-10"
              >
                <XIcon aria-hidden="true" />
              </Button>
            </div>
          </ResizablePanel>
        </>
      )}
    </ResizablePanelGroup>
  );
}
