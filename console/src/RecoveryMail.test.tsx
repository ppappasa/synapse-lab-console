// 메일·문자로 비밀번호·아이디 찾기, 열린 화면 (ADR-0055, ADR-0056 decision 12, ADR-0044 decision 7;
// TEST-RCVM-008, TEST-RCVS-008).
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecoveryPage } from "./signup/RecoveryPage";
import { SignupApi } from "./signup/api";
import { json } from "./testing/json";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function recoveryApi(handlers: Record<string, Handler>, channels: string[]) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (url === "/v1/synapse-lab/signup-settings") return json({ recoveryChannels: channels });
    const handler = handlers[`${method} ${url}`];
    if (!handler) throw new Error(`unexpected request ${method} ${url}`);
    return handler(url, init ?? {});
  });
  return { api: new SignupApi(fetchImpl), calls };
}

const PASSWORD_MAIL = "POST /v1/synapse-lab/recovery/password/email";
const CONFIRM = "POST /v1/synapse-lab/recovery/password/email/confirm";
const LOGIN_ID_MAIL = "POST /v1/synapse-lab/recovery/login-id/email";
const ADMIN_PASSWORD = "POST /v1/synapse-lab/recovery/password/admin-request";
const ACCEPTED = { codeValidMinutes: 10, resendAfterSeconds: 60 };

describe("Recovery by mail on the open pages (ADR-0055)", () => {
  it("draws no button until it knows which ways the server offers", async () => {
    let answer: (r: Response) => void = () => {};
    const settings = new Promise<Response>((resolve) => (answer = resolve));
    const api = new SignupApi((() => settings) as typeof fetch);
    render(<RecoveryPage kind="password" language="ko" client={api} />);
    // A button drawn now would change its look, or its place, when the answer arrives.
    expect(screen.queryByRole("button", { name: "관리자에게 요청" })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("불러오는 중");
    answer(json({ code: "internal_error", message: "x" }, 500));
    // Without the settings the administrator is still there.
    expect(await screen.findByRole("button", { name: "관리자에게 요청" })).toBeTruthy();
    expect(screen.queryByText("불러오는 중")).toBeNull();
  });

  it("offers the mail way only when the server does, beside the administrator", async () => {
    const { api } = recoveryApi({}, []);
    render(<RecoveryPage kind="password" language="ko" client={api} />);
    expect(await screen.findByRole("button", { name: "관리자에게 요청" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "메일로 코드 받기" })).toBeNull();
    cleanup();

    const withMail = recoveryApi({}, ["email"]);
    render(<RecoveryPage kind="password" language="ko" client={withMail.api} />);
    expect(await screen.findByRole("button", { name: "메일로 코드 받기" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "관리자에게 요청" })).toBeTruthy();
    // With a way of one's own the page does not read as if only an administrator could help.
    expect(screen.getByText("본인을 확인한 뒤 진행합니다.")).toBeTruthy();
    expect(screen.queryByText("지금은 관리자에게 요청해 주세요")).toBeNull();
    expect(screen.queryByText("관리자가 본인을 확인한 뒤 알려 드립니다.")).toBeNull();
    // No box for an address: the code goes to the one on file.
    expect(screen.queryByLabelText(/이메일|메일 주소/)).toBeNull();
  });

  it("asks for the code, then the new password, and says nothing of whether a mail was sent", async () => {
    const { api, calls } = recoveryApi(
      {
        [PASSWORD_MAIL]: () => json(ACCEPTED, 202),
        [CONFIRM]: () => json({ changed: true }),
      },
      ["email"]
    );
    render(<RecoveryPage kind="password" language="ko" client={api} />);
    fireEvent.change(await screen.findByLabelText("아이디"), { target: { value: "alice.dev" } });
    fireEvent.change(screen.getByLabelText("이름"), { target: { value: "Alice Dev" } });
    fireEvent.click(screen.getByRole("button", { name: "메일로 코드 받기" }));

    expect(await screen.findByText("메일로 받은 코드를 입력하세요")).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith("/password/email"))?.body).toEqual({
      loginId: "alice.dev",
      name: "Alice Dev",
    });
    // "If there is one", never "sent": the page cannot know.
    expect(screen.getByText(/인증된 이메일 주소가 있으면/)).toBeTruthy();
    // A new code cannot be asked for at once.
    expect((screen.getByRole("button", { name: /초 뒤에 다시 받을 수 있습니다/ }) as HTMLButtonElement).disabled).toBe(true);

    const code = screen.getByLabelText("코드 6자리");
    fireEvent.change(code, { target: { value: "12ab34cd56" } });
    expect((code as HTMLInputElement).value).toBe("123456");
    fireEvent.change(screen.getByLabelText("새 비밀번호"), { target: { value: "BrandNewPass!2027" } });
    fireEvent.change(screen.getByLabelText("새 비밀번호 확인"), { target: { value: "BrandNewPass!2028" } });
    fireEvent.click(screen.getByRole("button", { name: "비밀번호 바꾸기" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/서로 다릅니다/);
    expect(calls.some((c) => c.url.endsWith("/confirm"))).toBe(false);

    fireEvent.change(screen.getByLabelText("새 비밀번호 확인"), { target: { value: "BrandNewPass!2027" } });
    fireEvent.click(screen.getByRole("button", { name: "비밀번호 바꾸기" }));
    expect(await screen.findByText("비밀번호를 바꿨습니다")).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith("/confirm"))?.body).toEqual({
      loginId: "alice.dev",
      code: "123456",
      newPassword: "BrandNewPass!2027",
    });
    // Nothing the person typed stays on the page afterwards.
    expect(screen.queryByDisplayValue("BrandNewPass!2027")).toBeNull();
  });

  it("explains a code that does not work and a password the rules refuse, in the person's words", async () => {
    const { api } = recoveryApi(
      {
        [PASSWORD_MAIL]: () => json(ACCEPTED, 202),
        [CONFIRM]: vi
          .fn<Handler>()
          .mockImplementationOnce(() => json({ code: "recovery_code_invalid", message: "x" }, 400))
          .mockImplementationOnce(() =>
            json({ code: "validation_error", message: "x", details: { field: "password" } }, 400)
          )
          .mockImplementationOnce(() =>
            json({ code: "validation_error", message: "x", details: { field: "newPassword" } }, 400)
          ),
      },
      ["email"]
    );
    render(<RecoveryPage kind="password" language="en" client={api} />);
    fireEvent.change(await screen.findByLabelText("ID"), { target: { value: "alice.dev" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Alice Dev" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a code" }));
    await screen.findByText("Enter the code from the email");
    fireEvent.change(screen.getByLabelText("Six-digit code"), { target: { value: "123456" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "BrandNewPass!2027" } });
    fireEvent.change(screen.getByLabelText("Repeat the new password"), {
      target: { value: "BrandNewPass!2027" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/five wrong tries/);
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/at least 10 characters/));
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/different from the one/));
  });

  it("mails the login ID without ever showing it, and keeps the administrator route", async () => {
    const { api, calls } = recoveryApi(
      {
        [LOGIN_ID_MAIL]: () => json({ resendAfterSeconds: 60 }, 202),
        "POST /v1/synapse-lab/recovery/login-id/admin-request": () => json({ received: true }, 202),
      },
      ["email"]
    );
    render(<RecoveryPage kind="loginId" language="ko" client={api} />);
    fireEvent.change(await screen.findByLabelText("이름"), { target: { value: "Alice Dev" } });
    fireEvent.click(screen.getByRole("button", { name: "메일로 아이디 받기" }));
    expect(await screen.findByText("요청을 접수했습니다")).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith("/login-id/email"))?.body).toEqual({
      name: "Alice Dev",
      department: null,
    });
    expect(screen.getByText(/인증된 이메일 주소가 있으면 아이디를 보냈습니다/)).toBeTruthy();
    expect(screen.queryByTestId("recovery-result")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "관리자에게 요청" }));
    expect(await screen.findByText("요청을 접수했습니다", { selector: "h2" })).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith("/login-id/admin-request"))).toBe(true);
  });

  it("goes to an administrator from the code step with what was typed", async () => {
    const { api, calls } = recoveryApi(
      { [PASSWORD_MAIL]: () => json(ACCEPTED, 202), [ADMIN_PASSWORD]: () => json({ received: true }, 202) },
      ["email"]
    );
    render(<RecoveryPage kind="password" language="ko" client={api} />);
    fireEvent.change(await screen.findByLabelText("아이디"), { target: { value: "alice.dev" } });
    fireEvent.change(screen.getByLabelText("이름"), { target: { value: "Alice Dev" } });
    fireEvent.click(screen.getByRole("button", { name: "메일로 코드 받기" }));
    await screen.findByText("메일로 받은 코드를 입력하세요");
    fireEvent.click(screen.getByRole("button", { name: "관리자에게 요청" }));
    expect(await screen.findByText("요청을 접수했습니다")).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith("/admin-request"))?.body).toEqual({
      loginId: "alice.dev",
      name: "Alice Dev",
    });
  });

  it("stops offering the mail way when the server says it is gone", async () => {
    const { api } = recoveryApi(
      {
        [PASSWORD_MAIL]: () => json({ code: "recovery_mail_unavailable", message: "x" }, 403),
      },
      ["email"]
    );
    render(<RecoveryPage kind="password" language="ko" client={api} />);
    fireEvent.change(await screen.findByLabelText("아이디"), { target: { value: "alice.dev" } });
    fireEvent.change(screen.getByLabelText("이름"), { target: { value: "Alice Dev" } });
    fireEvent.click(screen.getByRole("button", { name: "메일로 코드 받기" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/지금은 이 방법을 쓸 수 없습니다/);
    expect(screen.queryByRole("button", { name: "메일로 코드 받기" })).toBeNull();
    expect(screen.getByRole("button", { name: "관리자에게 요청" })).toBeTruthy();
  });
});

const SMS_PASSWORD = "POST /v1/synapse-lab/recovery/password/sms";
const SMS_CONFIRM = "POST /v1/synapse-lab/recovery/password/sms/confirm";
const SMS_LOGIN_ID = "POST /v1/synapse-lab/recovery/login-id/sms";

describe("Recovery by text message on the open pages (ADR-0056)", () => {
  it("texts a code, sets the new password and speaks of the phone, never of mail", async () => {
    const { api, calls } = recoveryApi(
      { [SMS_PASSWORD]: () => json(ACCEPTED, 202), [SMS_CONFIRM]: () => json({ changed: true }) },
      ["sms"]
    );
    render(<RecoveryPage kind="password" language="ko" client={api} />);
    fireEvent.change(await screen.findByLabelText("아이디"), { target: { value: "alice.dev" } });
    fireEvent.change(screen.getByLabelText("이름"), { target: { value: "Alice Dev" } });
    expect(screen.queryByRole("button", { name: "메일로 코드 받기" })).toBeNull();
    // No box for a number: the code goes to the one on file.
    expect(screen.queryByLabelText(/전화|휴대폰/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "문자로 코드 받기" }));

    expect(await screen.findByText("문자로 받은 코드를 입력하세요")).toBeTruthy();
    expect(screen.getByText(/인증된 휴대폰 번호가 있으면/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("코드 6자리"), { target: { value: "123456" } });
    fireEvent.change(screen.getByLabelText("새 비밀번호"), { target: { value: "BrandNewPass!2027" } });
    fireEvent.change(screen.getByLabelText("새 비밀번호 확인"), { target: { value: "BrandNewPass!2027" } });
    fireEvent.click(screen.getByRole("button", { name: "비밀번호 바꾸기" }));
    expect(await screen.findByText("비밀번호를 바꿨습니다")).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith("/sms/confirm"))?.body).toEqual({
      loginId: "alice.dev",
      code: "123456",
      newPassword: "BrandNewPass!2027",
    });
  });

  it("texts the login ID without showing it", async () => {
    const { api, calls } = recoveryApi(
      { [SMS_LOGIN_ID]: () => json({ resendAfterSeconds: 60 }, 202) },
      ["sms"]
    );
    render(<RecoveryPage kind="loginId" language="en" client={api} />);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Alice Dev" } });
    fireEvent.click(screen.getByRole("button", { name: "Text me my ID" }));
    expect(await screen.findByText(/your ID was texted to it/)).toBeTruthy();
    expect(screen.queryByTestId("recovery-result")).toBeNull();
    expect(calls.find((c) => c.url.endsWith("/login-id/sms"))?.body).toEqual({
      name: "Alice Dev",
      department: null,
    });
  });

  it("stops offering text messages when the server says they are gone", async () => {
    const { api } = recoveryApi(
      { [SMS_PASSWORD]: () => json({ code: "recovery_sms_unavailable", message: "x" }, 403) },
      ["sms"]
    );
    render(<RecoveryPage kind="password" language="ko" client={api} />);
    fireEvent.change(await screen.findByLabelText("아이디"), { target: { value: "alice.dev" } });
    fireEvent.change(screen.getByLabelText("이름"), { target: { value: "Alice Dev" } });
    fireEvent.click(screen.getByRole("button", { name: "문자로 코드 받기" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/지금은 이 방법을 쓸 수 없습니다/);
    expect(screen.queryByRole("button", { name: "문자로 코드 받기" })).toBeNull();
    expect(screen.getByRole("button", { name: "관리자에게 요청" })).toBeTruthy();
  });
});
