/*
 * jsdom has no `PointerEvent`, which Base UI's checkboxes, radios and menus send with a click.
 * A mouse event with the pointer's fields is all they read.
 */
if (typeof window !== "undefined" && !window.PointerEvent) {
  class TestPointerEvent extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? "";
    }
  }
  window.PointerEvent = TestPointerEvent as unknown as typeof PointerEvent;
}

/* Nor a `ResizeObserver`, which `ResizablePanelGroup` needs. Nothing in jsdom changes size by itself. */
if (typeof window !== "undefined" && !window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
