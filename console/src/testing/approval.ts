import { fireEvent, screen } from "@testing-library/react";

/** Shows the checkboxes of an approval screen, which are hidden while deciding one by one. */
export function chooseSeveral(): void {
  fireEvent.click(screen.getByRole("button", { name: "여러 개 선택" }));
}

/** The list item of an approval screen that holds `inside`. */
export function queueItem(inside: HTMLElement): HTMLElement {
  return inside.closest<HTMLElement>("[role=listitem]")!;
}
