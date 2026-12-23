import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionConfirmModal, type ActionConfirmModalProps } from "./ActionConfirmModal";

// TEST-UI-056: the confirmation dialog keeps what is typed and never invites a saved password.

afterEach(cleanup);

function open(props: Partial<ActionConfirmModalProps> = {}) {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  render(
    <ActionConfirmModal
      title="반려"
      description="설명"
      confirmLabel="반려 확정"
      destructive
      requireReason
      submitting={false}
      onCancel={onCancel}
      onConfirm={onConfirm}
      {...props}
    />
  );
  return { onCancel, onConfirm, dialog: screen.getByRole("dialog", { name: "반려" }) };
}

describe("Confirmation dialog", () => {
  it("starts on the reason, and closes on Escape and on its X", async () => {
    const { onCancel } = open();
    const reason = screen.getByLabelText("사유 (필수)");
    await waitFor(() => expect(document.activeElement).toBe(reason));
    fireEvent.keyDown(reason, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("stays open when Escape ends a Hangul composition, and on a press outside", async () => {
    const { onCancel } = open();
    const reason = screen.getByLabelText("사유 (필수)");
    fireEvent.change(reason, { target: { value: "설명 부조" } });
    fireEvent.keyDown(reason, { key: "Escape", isComposing: true });
    fireEvent.keyDown(reason, { key: "Escape", keyCode: 229 });
    const backdrop = document.querySelector("[data-slot=dialog-overlay]")!;
    fireEvent.pointerDown(backdrop);
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(onCancel).not.toHaveBeenCalled();
    expect((reason as HTMLTextAreaElement).value).toBe("설명 부조");
  });

  it("cannot be left while the request is on its way", () => {
    const { onCancel, dialog } = open({ submitting: true });
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    fireEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("does not focus the password by itself, which would let the browser fill it in", async () => {
    const { dialog } = open({ requireReason: false, requireReauth: true });
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    const password = dialog.querySelector<HTMLInputElement>("input[type=password]")!;
    expect(password.readOnly).toBe(true);
    fireEvent.focus(password);
    expect(password.readOnly).toBe(false);
  });
});
