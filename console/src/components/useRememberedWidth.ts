import { useRef, useState } from "react";
import { usePanelRef, type Layout, type LayoutChangedMeta } from "react-resizable-panels";

/** The line a `ResizableHandle` draws takes this much from the panels' share of the group. */
const HANDLE_PX = 1;

function readStoredWidth(storageKey: string): number | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? Math.round(parsed) : null;
  } catch {
    return null;
  }
}

function writeStoredWidth(storageKey: string, width: number | null): void {
  try {
    if (width === null) window.localStorage.removeItem(storageKey);
    else window.localStorage.setItem(storageKey, String(width));
  } catch {
    // Ignore storage quota or restricted environment errors.
  }
}

/**
 * The pixel width of one panel of a `ResizablePanelGroup`, kept per browser. The group speaks in
 * shares of itself, so a width the user picks is turned back into pixels before it is kept.
 */
export function useRememberedWidth(storageKey: string, panelId: string, defaultWidth: number) {
  const panelRef = usePanelRef();
  const groupRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => readStoredWidth(storageKey) ?? defaultWidth);

  /** Keeps what the user chose by dragging or with the keyboard, not what the window forced. */
  const onLayoutChanged = (layout: Layout, meta: LayoutChangedMeta) => {
    const share = layout[panelId];
    if (!meta.isUserInteraction || share === undefined) return;
    const room = (groupRef.current?.offsetWidth ?? 0) - HANDLE_PX;
    const next = Math.round((room * share) / 100);
    if (next <= 0) return;
    setWidth(next);
    writeStoredWidth(storageKey, next);
  };

  const reset = () => {
    setWidth(defaultWidth);
    writeStoredWidth(storageKey, null);
    panelRef.current?.resize(defaultWidth);
  };

  return { width, panelRef, groupRef, onLayoutChanged, reset };
}
