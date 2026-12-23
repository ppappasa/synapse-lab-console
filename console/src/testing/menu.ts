import { within } from "@testing-library/react";

/** The buttons of the pages in a rail menu, without those that open and close its groups. */
export function pageButtons(menu: HTMLElement): HTMLElement[] {
  return within(menu)
    .getAllByRole("button")
    .filter((button) => !button.hasAttribute("aria-expanded"));
}
