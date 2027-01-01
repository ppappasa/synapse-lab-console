/*
 * jsdom lays nothing out, so a `ResizablePanelGroup` would find every panel 0px wide. This gives
 * the group a width, each panel its share of it and every part its place from left to right, which
 * is all the library measures.
 */
const HANDLE_PX = 1;

function panelsOf(group: Element): HTMLElement[] {
  return [...group.children].filter((child) => child.hasAttribute("data-panel")) as HTMLElement[];
}

function groupWidthOf(group: Element, width: number): number {
  return width - HANDLE_PX * group.querySelectorAll(":scope > [data-separator]").length;
}

/** The width a panel is drawn at in a group `width` px wide. */
export function panelWidth(panel: Element, width: number): number {
  const group = panel.parentElement!;
  const grows = panelsOf(group).map((p) => Number.parseFloat(p.style.flexGrow) || 0);
  const total = grows.reduce((sum, grow) => sum + grow, 0);
  const at = panelsOf(group).indexOf(panel as HTMLElement);
  const share = total > 0 ? grows[at]! / total : 1 / grows.length;
  return Math.round(groupWidthOf(group, width) * share);
}

function leftOf(element: Element, width: number): number {
  let left = 0;
  for (let at = element.previousElementSibling; at; at = at.previousElementSibling) {
    if (at.hasAttribute("data-panel")) left += panelWidth(at, width);
    else if (at.hasAttribute("data-separator")) left += HANDLE_PX;
  }
  return left;
}

/** Lays out every group `width` px wide until the returned function is called. */
export function layOutPanels(width: number): () => void {
  const proto = HTMLElement.prototype;
  const offsetWidth = Object.getOwnPropertyDescriptor(proto, "offsetWidth")!;
  const offsetHeight = Object.getOwnPropertyDescriptor(proto, "offsetHeight")!;
  // The library orders a group's parts by where they start.
  const offsetLeft = Object.getOwnPropertyDescriptor(proto, "offsetLeft")!;
  Object.defineProperty(proto, "offsetLeft", {
    configurable: true,
    get(this: HTMLElement) {
      const inGroup = this.hasAttribute("data-panel") || this.hasAttribute("data-separator");
      return inGroup ? leftOf(this, width) : 0;
    },
  });
  Object.defineProperty(proto, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hasAttribute("data-group")) return width;
      if (this.hasAttribute("data-panel")) return panelWidth(this, width);
      return this.hasAttribute("data-separator") ? HANDLE_PX : 0;
    },
  });
  Object.defineProperty(proto, "offsetHeight", { configurable: true, get: () => 800 });
  return () => {
    Object.defineProperty(proto, "offsetLeft", offsetLeft);
    Object.defineProperty(proto, "offsetWidth", offsetWidth);
    Object.defineProperty(proto, "offsetHeight", offsetHeight);
  };
}
