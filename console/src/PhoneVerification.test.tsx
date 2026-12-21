import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSettings } from "./components/AccountSettings";
import { AdminApiClient, type AccountContactVerificationDto } from "./lib/api-client";
import { json } from "./testing/json";

afterEach(cleanup);

const BASE_ACCOUNT = {
  id: "usr_alice",
  loginId: "alice.dev",
  name: "Alice Dev",
  department: "Platform",
  email: "alice@corp.example.com",
  phone: "010-1234-5678",
  avatar: "initial",
  groups: [] as { id: string; name: string }[],
  emailVerification: { verified: false, available: false },
};

/** A server whose one account proves its number by a texted code. */
function fakeServer(start: AccountContactVerificationDto, refuseRequest?: [number, string]) {
  let verification = start;
  const calls: string[] = [];
  const account = () => ({ ...BASE_ACCOUNT, phoneVerification: verification });
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url}`);
    if (url === "/admin/api/auth/account" && method === "GET") return json(account());
    if (url === "/admin/api/auth/account/phone-verification") {
      if (refuseRequest) {
        const [status, code] = refuseRequest;
        return json({ code, message: "refused" }, status);
      }
      verification = {
        ...verification,
        pending: {
          delivery: "QUEUED",
          expiresAt: "2026-12-21T10:10:00Z",
          resendAfterSeconds: 60,
        },
      };
      return json({ expiresAt: "2026-12-21T10:10:00Z", resendAfterSeconds: 60 }, 202);
    }
    if (url === "/admin/api/auth/account/phone-verification/confirm") {
      verification = { verified: true, available: true };
      return json(account());
    }
    if (url.startsWith("/admin/api/auth/activity")) return json({ items: [], nextCursor: null });
    return json({ items: [] });
  });
  const client = new AdminApiClient({ fetchImpl });
  client.setCsrfToken("t");
  return { client, calls };
}

function renderAccount(server: ReturnType<typeof fakeServer>, onError = vi.fn()) {
  render(
    <AccountSettings
      api={server.client}
      admin={{ roles: [], delegations: [], leaderGroups: [] }}
      onError={onError}
      onSignedOut={() => undefined}
    />,
  );
  return onError;
}

describe("Phone verification on the account page", () => {
  it("TEST-PHONE-006 offers the button only when a text can be sent", async () => {
    renderAccount(fakeServer({ verified: false, available: false }));
    expect((await screen.findByTestId("account-phone")).textContent).toBe("010-1234-5678");
    expect(screen.getByTestId("phone-verification-state").textContent).toBe("인증 안 됨");
    expect(screen.queryByRole("button", { name: "인증하기" })).toBeNull();
    cleanup();

    renderAccount(fakeServer({ verified: true, available: true }));
    await screen.findByTestId("account-phone");
    expect(screen.getByTestId("phone-verification-state").textContent).toBe("인증됨");
    expect(screen.queryByRole("button", { name: "인증하기" })).toBeNull();
  });

  it("TEST-PHONE-007 asks for a text, says only that it was queued, and closes once verified", async () => {
    const server = fakeServer({ verified: false, available: true });
    renderAccount(server);
    fireEvent.click(await screen.findByRole("button", { name: "인증하기" }));
    const dialog = await screen.findByRole("dialog", { name: "전화번호 인증" });
    expect(dialog.textContent).toContain("010-1234-5678");

    fireEvent.click(within(dialog).getByRole("button", { name: "코드 보내기" }));
    const status = await within(dialog).findByTestId("phone-delivery");
    expect(status.getAttribute("data-delivery")).toBe("QUEUED");
    expect(status.textContent).not.toContain("받았습니다");

    fireEvent.change(within(dialog).getByLabelText("인증 코드 (6자리)"), {
      target: { value: "123456" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "확인" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("phone-verification-state").textContent).toBe("인증됨");
    expect(server.calls).toContain("POST /admin/api/auth/account/phone-verification/confirm");
  });

  it("TEST-PHONE-008 says why a text cannot be asked for", async () => {
    const onError = renderAccount(
      fakeServer({ verified: false, available: true }, [409, "unsupported_number"]),
    );
    fireEvent.click(await screen.findByRole("button", { name: "인증하기" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "코드 보내기" }));
    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(JSON.stringify(onError.mock.calls[0])).toContain("보낼 수 없는 번호");
  });
});
