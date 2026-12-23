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

// jsdom has no `matchMedia`, which shadcn/ui's sidebar asks for: a wide window, until a test says else.
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}
