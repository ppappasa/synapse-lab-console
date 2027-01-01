import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { layOutPanels, panelWidth } from "../testing/panels";
import { ResizableSplit } from "./ResizableSplit";

const ROOM = 1201;
const detailWidth = () => panelWidth(document.getElementById("split-detail")!, ROOM);
const separator = () => screen.getByRole("separator", { name: "상세 패널 너비 조절" });

function Split(props: { storageKey: string; open?: boolean; onClose?: () => void }) {
  return (
    <ResizableSplit
      open={props.open ?? true}
      onClose={props.onClose ?? (() => {})}
      closeLabel="상세 닫기"
      storageKey={props.storageKey}
      defaultWidth={330}
      minWidth={280}
      maxWidth={540}
      left={<div>left</div>}
      right={<div>right</div>}
    />
  );
}

describe("ResizableSplit", () => {
  let restoreLayout: () => void;

  beforeEach(() => {
    window.localStorage.clear();
    restoreLayout = layOutPanels(ROOM);
  });

  afterEach(() => {
    cleanup();
    restoreLayout();
  });

  it("renders with defaultWidth and clamps stored width within bounds", () => {
    const { unmount } = render(<Split storageKey="test:split-a" />);
    expect(detailWidth()).toBe(330);
    unmount();

    window.localStorage.setItem("test:split-b", "9999");
    render(<Split storageKey="test:split-b" />);
    expect(detailWidth()).toBe(540);
  });

  it("adjusts width from the keyboard, resets on double-click, and persists", async () => {
    render(<Split storageKey="test:split-kbd" />);
    const press = (key: string) => act(async () => void fireEvent.keyDown(separator(), { key }));

    // The handle moves a twentieth of the split at a time.
    await press("ArrowLeft");
    expect(detailWidth()).toBe(390);
    expect(window.localStorage.getItem("test:split-kbd")).toBe("390");
    await press("ArrowRight");
    expect(detailWidth()).toBe(330);

    await press("Home");
    expect(detailWidth()).toBe(540);
    await press("End");
    expect(detailWidth()).toBe(280);

    await act(async () => void fireEvent.doubleClick(separator()));
    expect(detailWidth()).toBe(330);
    expect(window.localStorage.getItem("test:split-kbd")).toBeNull();
  });

  it("is shadcn/ui's handle as a line alone, with no grip", () => {
    render(<Split storageKey="test:split-style" />);
    expect(separator().getAttribute("data-slot")).toBe("resizable-handle");
    expect(separator().childElementCount).toBe(0);
  });

  it("shows the list alone until a row is chosen, and closes the detail from its X", () => {
    const onClose = vi.fn();
    const props = { storageKey: "test:split-open", onClose };
    const { rerender } = render(<Split {...props} open={false} />);
    // Nothing is chosen: the list takes the whole width, with no detail, handle or close button.
    expect(screen.getByText("left")).toBeTruthy();
    expect(screen.queryByText("right")).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.queryByRole("button", { name: "상세 닫기" })).toBeNull();

    rerender(<Split {...props} open />);
    // The detail slides in from the right beside the list.
    expect(detailWidth()).toBe(330);
    expect(screen.getByText("right")).toBeTruthy();
    expect(screen.getByTestId("inspector").className).toContain("inspector-enter");

    fireEvent.click(screen.getByRole("button", { name: "상세 닫기" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
