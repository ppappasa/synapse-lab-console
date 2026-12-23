// 설정 > 인증 and the device reset in the user detail (issue #94, ADR-0049; TEST-2FA-012).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { AdminApiClient, type AdminMeResponse, type ApiAdminRole } from "./lib/api-client";
import { json } from "./testing/json";
import { withSession } from "./testing/session";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function signedIn(roles: ApiAdminRole[]): AdminMeResponse {
  return {
    id: "usr_admin",
    loginId: "console.admin",
    name: "Console Admin",
    roles,
    delegations: [],
    csrfToken: "t",
  };
}

interface Call {
  method: string;
  url: string;
  body: unknown;
}

function fakeServer(
  options: {
    method?: string;
    mail?: boolean;
    sms?: boolean;
    deviceRequired?: boolean;
    conflict?: boolean;
  } = {}
) {
  const calls: Call[] = [];
  let version = 1;
  let chosen = options.method ?? "app";
  const mail = options.mail ?? false;
  const sms = options.sms ?? false;
  let deviceRequired = options.deviceRequired ?? true;
  const settings = () => ({
    version,
    method: chosen,
    effectiveMethod: (chosen === "email" && !mail) || (chosen === "sms" && !sms) ? "app" : chosen,
    methods: [
      { method: "app", available: true, registeredDevices: 12 },
      { method: "email", available: mail, verifiedAccounts: 8, eligibleAccounts: 15 },
      { method: "sms", available: sms, verifiedAccounts: 3, eligibleAccounts: 15 },
    ],
    device: { required: deviceRequired, registeredAccounts: 12, unregisteredAccounts: 3 },
  });
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    if (url === "/admin/api/settings/two-factor") {
      if (method === "PUT") {
        if (options.conflict) {
          return json({ code: "verification_method_unavailable", message: "x" }, 409);
        }
        if (body.method) chosen = body.method;
        if (body.deviceRequired !== undefined) deviceRequired = body.deviceRequired;
        version += 1;
      }
      return json(settings());
    }
    if (url === "/admin/api/auth/reauth") return new Response(null, { status: 204 });
    if (url === "/admin/api/auth/session") return json({ idleMinutes: 30, remainingSeconds: 1800 });
    if (url.startsWith("/admin/api/approvals/summary")) {
      return json({ pendingUsers: 0, pendingSkills: 0, pendingSkillDeletions: 0 });
    }
    return json({ items: [] });
  });
  const client = new AdminApiClient({ fetchImpl: withSession(fetchImpl) });
  client.setCsrfToken("t");
  return { client, calls };
}

function openTwoFactor() {
  fireEvent.click(screen.getByRole("button", { name: "설정" }));
  const nav = screen.getByRole("navigation", { name: "설정 메뉴" });
  fireEvent.click(within(nav).getByRole("button", { name: "인증" }));
}

function typePassword(dialog: HTMLElement) {
  const password = dialog.querySelector('input[type="password"]') as HTMLInputElement;
  fireEvent.focus(password);
  fireEvent.change(password, { target: { value: "CorpRootKey!2026" } });
}

describe("설정 > 인증", () => {
  it("is in the system administrator's settings only", async () => {
    const admin = fakeServer();
    render(<App client={admin.client} initialAdmin={signedIn(["SYSTEM_ADMIN"])} />);
    fireEvent.click(screen.getByRole("button", { name: "설정" }));
    expect(
      within(screen.getByRole("navigation", { name: "설정 메뉴" })).getByRole("button", {
        name: "인증",
      })
    ).toBeTruthy();
    cleanup();

    for (const role of ["USER_ADMIN", "SKILL_ADMIN", "AUDITOR"] as const) {
      const other = fakeServer();
      render(<App client={other.client} initialAdmin={signedIn([role])} />);
      fireEvent.click(screen.getByRole("button", { name: "설정" }));
      const nav = screen.getByRole("navigation", { name: "설정 메뉴" });
      expect(within(nav).queryByRole("button", { name: "인증" })).toBeNull();
      cleanup();
    }
  });

  async function openPage(api: ReturnType<typeof fakeServer>) {
    render(<App client={api.client} initialAdmin={signedIn(["SYSTEM_ADMIN"])} />);
    openTwoFactor();
    return screen.findByTestId("two-factor-settings");
  }
  const segment = (name: string) =>
    // Read behind an open dialog too, where the page is hidden from assistive technology.
    within(screen.getByRole("group", { name: "본인 확인 방법", hidden: true })).getByRole("button", {
      name,
      hidden: true,
    }) as HTMLButtonElement;
  const chosen = (name: string) => segment(name).getAttribute("aria-pressed") === "true";
  const current = () => screen.getByTestId("method-current");

  it("offers the three methods side by side, and no way to turn verification off", async () => {
    const api = fakeServer();
    const page = await openPage(api);

    expect(await screen.findByRole("heading", { name: "인증" })).toBeTruthy();
    expect(chosen("앱 숫자 매칭")).toBe(true);
    expect(within(current()).getByText("등록 기기 12대")).toBeTruthy();
    // Mail and text messages cannot be chosen before they are set up: the segments are off and
    // say why.
    expect(segment("이메일 코드").disabled).toBe(true);
    expect(segment("문자 코드").disabled).toBe(true);
    const why = (name: string) =>
      document.getElementById(segment(name).getAttribute("aria-describedby")!)!.textContent;
    expect(why("이메일 코드")).toContain("시험 발송에 성공해야");
    expect(why("문자 코드")).toContain("문자 게이트웨이를 연결하고 시험 발송에 성공해야");
    // Pressing the chosen one asks for nothing.
    fireEvent.click(segment("앱 숫자 매칭"));
    expect(screen.queryByRole("dialog")).toBeNull();
    // The only switch is the device requirement.
    expect(within(page).getAllByRole("switch")).toHaveLength(1);
  });

  it("keeps the method choosable while no device is required", async () => {
    await openPage(fakeServer({ mail: true, deviceRequired: false }));

    expect(segment("이메일 코드").disabled).toBe(false);
    expect(segment("앱 숫자 매칭").disabled).toBe(false);
  });

  it("changes the method only after a reason and the password", async () => {
    const api = fakeServer({ mail: true });
    await openPage(api);

    fireEvent.click(segment("이메일 코드"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/15명 중 8명/)).toBeTruthy();
    expect(api.calls.some((c) => c.method === "PUT")).toBe(false);
    // The selection has not moved yet.
    expect(chosen("앱 숫자 매칭")).toBe(true);
    const confirm = within(dialog).getByRole("button", { name: "변경" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "메일로 전환" } });
    typePassword(dialog);
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({
        version: 1,
        method: "email",
        reason: "메일로 전환",
      })
    );
    await waitFor(() => expect(chosen("이메일 코드")).toBe(true));
    expect(chosen("앱 숫자 매칭")).toBe(false);
    expect(within(current()).getByText(/이메일 인증 8\/15명/)).toBeTruthy();
    expect(api.calls.some((c) => c.url === "/admin/api/auth/reauth")).toBe(true);
  });

  it("says that the app applies while the chosen method cannot work, and links to the setup", async () => {
    await openPage(fakeServer({ method: "email" }));

    expect(screen.getByTestId("method-fallback-note").textContent).toContain("이메일 코드");
    expect(chosen("이메일 코드")).toBe(true);
    // Email is chosen already: the line says how it comes back, not how to choose it.
    expect(within(current()).getByText(/다시 적용됩니다/)).toBeTruthy();
    expect(within(current()).queryByText(/고를 수 있습니다/)).toBeNull();
    // Pressing the app, which already applies, keeps it for good.
    fireEvent.click(segment("앱 숫자 매칭"));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "취소" })
    );

    fireEvent.click(within(current()).getByRole("button", { name: "연동 설정 열기" }));
    expect(await screen.findByRole("heading", { name: "연동" })).toBeTruthy();
  });

  it("closes the dialog and reads again when the method stopped being available", async () => {
    const api = fakeServer({ mail: true, conflict: true });
    await openPage(api);
    fireEvent.click(segment("이메일 코드"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "메일로 전환" } });
    typePassword(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "변경" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText(/이 방법은 연동을 설정하고/)).toBeTruthy();
    expect(chosen("앱 숫자 매칭")).toBe(true);
  });

  it("lets text messages be chosen once the gateway passed its test, saying how many it reaches", async () => {
    const api = fakeServer({ sms: true });
    await openPage(api);
    expect(segment("문자 코드").disabled).toBe(false);
    fireEvent.click(segment("문자 코드"));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/전화번호 인증을 마친 계정은 15명 중 3명/)).toBeTruthy();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "문자 게이트웨이 도입" } });
    typePassword(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "변경" }));

    await waitFor(() =>
      expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({
        version: 1,
        method: "sms",
        reason: "문자 게이트웨이 도입",
      })
    );
    await waitFor(() => expect(chosen("문자 코드")).toBe(true));
    expect(within(current()).getByText("문자 게이트웨이 연결됨 · 전화번호 인증 3/15명")).toBeTruthy();
    expect(within(current()).getByRole("button", { name: "연동 설정 열기" })).toBeTruthy();
  });

  it("says the app applies while the chosen text gateway cannot work", async () => {
    const api = fakeServer({ method: "sms" });
    await openPage(api);
    expect(screen.getByTestId("method-fallback-note").textContent).toContain("문자 코드");
    expect(within(current()).getByText(/문자 게이트웨이 연결을 확인하고/)).toBeTruthy();
  });
});

describe("설정 > 인증 > 기기 등록 필수", () => {
  const deviceSwitch = () => screen.getByRole("switch", { name: "기기 등록 필수", hidden: true });

  it("shows the device requirement on, with how many accounts have a device", async () => {
    const api = fakeServer();
    render(<App client={api.client} initialAdmin={signedIn(["SYSTEM_ADMIN"])} />);
    openTwoFactor();
    const page = await screen.findByTestId("two-factor-settings");
    expect(within(page).getByRole("heading", { name: "기기" })).toBeTruthy();
    expect(within(page).getByRole("heading", { name: "본인 확인 방법" })).toBeTruthy();
    expect(within(page).getByText(/등록 12명 \/ 미등록 3명/)).toBeTruthy();
    expect(deviceSwitch().getAttribute("aria-checked")).toBe("true");
    // Nothing to warn about while it is on.
    expect(within(page).queryByTestId("device-required-off-note")).toBeNull();
  });

  it("turns off only after a reason and the password, and keeps saying it is off", async () => {
    const api = fakeServer();
    render(<App client={api.client} initialAdmin={signedIn(["SYSTEM_ADMIN"])} />);
    openTwoFactor();
    await screen.findByTestId("two-factor-settings");
    fireEvent.click(deviceSwitch());

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/비밀번호만으로 어느 PC에서나 로그인/)).toBeTruthy();
    expect(api.calls.some((c) => c.method === "PUT")).toBe(false);
    expect(deviceSwitch().getAttribute("aria-checked")).toBe("true");
    const confirm = within(dialog).getByRole("button", { name: "끄기" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "클라이언트 배포 전" } });
    typePassword(dialog);
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({
        version: 1,
        deviceRequired: false,
        reason: "클라이언트 배포 전",
      })
    );
    await waitFor(() => expect(deviceSwitch().getAttribute("aria-checked")).toBe("false"));
    // The standing note stays while it is off.
    expect((await screen.findByTestId("device-required-off-note")).textContent).toContain(
      "비밀번호만으로 어느 PC에서나 로그인"
    );
  });

  it("turns on after a confirmation that names the accounts without a device, with no reason", async () => {
    const api = fakeServer({ deviceRequired: false });
    render(<App client={api.client} initialAdmin={signedIn(["SYSTEM_ADMIN"])} />);
    openTwoFactor();
    await screen.findByTestId("two-factor-settings");
    fireEvent.click(deviceSwitch());

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/기기를 등록하지 않은 3개 계정/)).toBeTruthy();
    // No reason box: only the password.
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    expect(api.calls.some((c) => c.method === "PUT")).toBe(false);
    typePassword(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "켜기" }));

    await waitFor(() =>
      expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({
        version: 1,
        deviceRequired: true,
      })
    );
    await waitFor(() => expect(deviceSwitch().getAttribute("aria-checked")).toBe("true"));
    expect(screen.queryByTestId("device-required-off-note")).toBeNull();
  });
});

describe("2차 인증 기기 in the user detail", () => {
  function openUser(device: Record<string, unknown> | undefined) {
    const writes: { url: string; body: Record<string, unknown> }[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (init?.method && init.method !== "GET") {
        writes.push({ url, body: JSON.parse(String(init.body ?? "{}")) });
        return new Response(null, { status: url.endsWith("/auth/reauth") ? 204 : 200 });
      }
      const item = {
        id: "usr_a",
        loginId: "alice.kim",
        name: "alice.kim",
        department: "Engineering",
        status: "ACTIVE",
        version: 4,
        locked: false,
        skillAccess: true,
        roles: [],
        createdAt: "2026-12-01T00:00:00Z",
      };
      if (url === "/admin/api/users/usr_a") {
        return json({ ...item, purpose: "x", activeSessions: [], twoFactorDevice: device });
      }
      if (url.includes("/approvals/summary")) return json({ pendingUsers: 0 });
      if (url.startsWith("/admin/api/users")) return json({ items: [item] });
      return json({ items: [] });
    });
    const client = new AdminApiClient({ fetchImpl: withSession(fetchImpl) });
    client.setCsrfToken("t");
    render(<App client={client} initialAdmin={signedIn(["SYSTEM_ADMIN"])} />);
    fireEvent.click(screen.getByRole("button", { name: "사용자" }));
    return writes;
  }

  async function choose() {
    fireEvent.click(await screen.findByText("alice.kim", { selector: "td span" }));
    await screen.findByRole("heading", { name: "alice.kim", level: 2 });
  }

  it("shows the device as plain text and resets it only with a reason and the password", async () => {
    const writes = openUser({
      name: "<b>Alice 노트북</b>",
      registeredAt: "2026-12-10T01:00:00Z",
      lockedUntil: "2026-12-18T02:00:00Z",
    });
    await choose();

    const row = screen.getByTestId("user-two-factor-device");
    expect(row.textContent).toContain("<b>Alice 노트북</b>");
    expect(row.querySelector("b")).toBeNull();
    expect(row.textContent).toContain("승인 잠금 중");

    fireEvent.click(screen.getByRole("button", { name: "2차 인증 기기 초기화" }));
    const dialog = await screen.findByRole("dialog");
    expect(writes).toHaveLength(0);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "기기 분실" } });
    typePassword(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "초기화" }));

    await waitFor(() =>
      expect(writes.find((w) => w.url.endsWith("/two-factor/reset"))?.body).toEqual({
        reason: "기기 분실",
      })
    );
    expect(writes.some((w) => w.url === "/admin/api/auth/reauth")).toBe(true);
  });

  it("offers no reset when no device is registered", async () => {
    openUser(undefined);
    await choose();
    expect(screen.getByTestId("user-two-factor-device").textContent).toBe("등록 안 됨");
    expect(screen.queryByRole("button", { name: "2차 인증 기기 초기화" })).toBeNull();
  });
});
