// 설정 > 연동: the SMS gateway (issue #93, ADR-0056; TEST-SMS-008).
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SmsSettings } from "./components/SmsSettings";
import { AdminApiClient, type AdminSmsSettingsDto } from "./lib/api-client";
import { json } from "./testing/json";

afterEach(cleanup);

const EMPTY: AdminSmsSettingsDto = {
  version: 0,
  configured: false,
  available: false,
  headers: [],
  formFields: [],
  secretNames: [],
  successValues: [],
  dailyLimit: 200,
  messagesLast24Hours: 0,
  outbox: { queued: 0, sentLast24Hours: 0, failedLast24Hours: 0 },
};

const SAVED: AdminSmsSettingsDto = {
  ...EMPTY,
  version: 1,
  configured: true,
  url: "https://sms.corp.example/send",
  headers: [{ name: "Authorization", value: "Bearer {secret.key}" }],
  bodyFormat: "JSON",
  jsonBody: '{"to":"{to}","text":"{text}"}',
  secretNames: ["key"],
  countryCode: "82",
  numberFormat: "NATIONAL",
};

interface Call {
  method: string;
  url: string;
  body: Record<string, unknown> | undefined;
}

function fakeServer(
  initial: AdminSmsSettingsDto = EMPTY,
  options: { testFails?: string; saveRefusesField?: string } = {}
) {
  const calls: Call[] = [];
  let sms = initial;
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    if (url === "/admin/api/auth/reauth") return new Response(null, { status: 204 });
    if (url === "/admin/api/settings/sms/test") {
      if (options.testFails)
        return json({ ok: false, failure: options.testFails, settings: sms });
      sms = { ...sms, available: true, testedAt: "2026-12-21T01:00:00Z" };
      return json({ ok: true, settings: sms });
    }
    if (method === "PUT") {
      if (options.saveRefusesField)
        return json(
          {
            code: "validation_error",
            message: "refused",
            details: { field: options.saveRefusesField },
          },
          400
        );
      sms = {
        ...EMPTY,
        messagesLast24Hours: sms.messagesLast24Hours,
        outbox: sms.outbox,
        version: sms.version + 1,
        configured: true,
        url: body.url,
        headers: body.headers,
        bodyFormat: body.bodyFormat,
        jsonBody: body.jsonBody,
        formFields: body.formFields ?? [],
        secretNames: body.secrets.map((s: { name: string }) => s.name),
        countryCode: body.countryCode,
        numberFormat: body.numberFormat,
        dailyLimit: body.dailyLimit,
      };
    }
    if (method === "DELETE") sms = { ...EMPTY, version: sms.version + 1 };
    return json(sms);
  });
  const client = new AdminApiClient({ fetchImpl });
  client.setCsrfToken("t");
  return { client, calls };
}

async function show(api: ReturnType<typeof fakeServer>) {
  render(<SmsSettings api={api.client} onError={vi.fn()} />);
  return screen.findByRole("region", { name: "문자(SMS)" });
}

function type(dialog: HTMLElement, selector: string, value: string) {
  fireEvent.change(dialog.querySelector(selector) as HTMLElement, {
    target: { value },
  });
}

function typePassword(dialog: HTMLElement) {
  fireEvent.focus(dialog.querySelector("#action-reauth-input") as HTMLElement);
  type(dialog, "#action-reauth-input", "CorpRootKey!2026");
}

const button = (dialog: HTMLElement, name: string) =>
  within(dialog).getByRole("button", { name }) as HTMLButtonElement;

describe("설정 > 연동: 문자", () => {
  it("saves a new gateway only when complete, with a reason and the password", async () => {
    const api = fakeServer();
    const section = await show(api);
    expect(within(section).getByTestId("sms-status").textContent).toBe(
      "등록되지 않음"
    );
    fireEvent.click(within(section).getByRole("button", { name: "문자 연동 등록" }));
    const dialog = await screen.findByRole("dialog");
    type(dialog, "#action-reason-input", "first setup");
    typePassword(dialog);
    expect(button(dialog, "저장").disabled).toBe(true);

    type(dialog, "#sms-url", "https://sms.corp.example/send");
    fireEvent.click(button(dialog, "비밀 (선택) 추가"));
    type(dialog, '[aria-label="비밀 (선택) 1 이름"]', "key");
    // A new secret needs a value.
    expect(button(dialog, "저장").disabled).toBe(true);
    type(dialog, '[aria-label="비밀 (선택) 1 값"]', "s3cret-key");
    fireEvent.click(button(dialog, "저장"));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const put = api.calls.find((c) => c.method === "PUT")!;
    expect(put.body).toMatchObject({
      version: 0,
      url: "https://sms.corp.example/send",
      bodyFormat: "JSON",
      secrets: [{ name: "key", value: "s3cret-key" }],
      countryCode: "82",
      numberFormat: "NATIONAL",
      reason: "first setup",
    });
    expect(put.body).not.toHaveProperty("successPointer");
    const summary = within(section).getByTestId("sms-summary");
    expect(summary.textContent).toContain("key (저장됨)");
    expect(section.textContent).not.toContain("s3cret-key");
  });

  it("keeps a saved secret for the same server and asks again for another", async () => {
    const api = fakeServer(SAVED);
    const section = await show(api);
    fireEvent.click(within(section).getByRole("button", { name: "수정" }));
    const dialog = await screen.findByRole("dialog");
    type(dialog, "#action-reason-input", "moved");
    typePassword(dialog);
    expect(button(dialog, "저장").disabled).toBe(false);

    type(dialog, "#sms-url", "https://sms.other.example/send");
    expect(within(dialog).getByText(/저장된 비밀을 다시 입력/)).toBeTruthy();
    expect(button(dialog, "저장").disabled).toBe(true);

    // An `http` address takes no secret at all.
    type(dialog, "#sms-url", "http://sms.corp.example/send");
    expect(within(dialog).getByText(/https 주소에서만/)).toBeTruthy();
    expect(dialog.querySelector("#sms-ca")).toBeNull();

    type(dialog, "#sms-url", "https://sms.corp.example/v2");
    fireEvent.click(button(dialog, "저장"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const put = api.calls.find((c) => c.method === "PUT")!;
    expect(put.body?.secrets).toEqual([{ name: "key" }]);
  });

  it("says which part the server refused and keeps the form open", async () => {
    const api = fakeServer(SAVED, { saveRefusesField: "jsonBody" });
    const section = await show(api);
    fireEvent.click(within(section).getByRole("button", { name: "수정" }));
    const dialog = await screen.findByRole("dialog");
    type(dialog, "#action-reason-input", "body");
    typePassword(dialog);
    fireEvent.click(button(dialog, "저장"));
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "{to}와 {text}"
    );
  });

  it("shows a failed test in words and marks a passed one available", async () => {
    const failing = fakeServer(SAVED, { testFails: "auth_failed" });
    let section = await show(failing);
    fireEvent.click(within(section).getByRole("button", { name: "시험 발송" }));
    let dialog = await screen.findByRole("dialog");
    type(dialog, "#sms-test-to", "010-1234-5678");
    typePassword(dialog);
    fireEvent.click(button(dialog, "보내기"));
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "인증을 거절"
    );
    cleanup();

    const passing = fakeServer(SAVED);
    section = await show(passing);
    fireEvent.click(within(section).getByRole("button", { name: "시험 발송" }));
    dialog = await screen.findByRole("dialog");
    type(dialog, "#sms-test-to", "010-1234-5678");
    typePassword(dialog);
    fireEvent.click(button(dialog, "보내기"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(section).getByTestId("sms-status").textContent).toBe("사용 가능");
    expect(passing.calls.find((c) => c.url.endsWith("/test"))?.body).toEqual({
      version: 1,
      to: "010-1234-5678",
    });
  });

  it("deletes with a reason and the password", async () => {
    const api = fakeServer(SAVED);
    const section = await show(api);
    fireEvent.click(within(section).getByRole("button", { name: "문자 연동 삭제" }));
    const dialog = await screen.findByRole("dialog");
    type(dialog, "#action-reason-input", "retired");
    typePassword(dialog);
    fireEvent.click(button(dialog, "삭제"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.calls.find((c) => c.method === "DELETE")?.body).toEqual({
      version: 1,
      reason: "retired",
    });
    expect(within(section).getByTestId("sms-status").textContent).toBe(
      "등록되지 않음"
    );
  });

  it("shows the limit beside the last day's texts and saves another", async () => {
    const api = fakeServer({
      ...SAVED,
      dailyLimit: 50,
      messagesLast24Hours: 7,
      outbox: {
        queued: 1,
        sentLast24Hours: 5,
        failedLast24Hours: 1,
        lastFailure: "interrupted",
      },
    });
    const section = await show(api);
    const summary = within(section).getByTestId("sms-summary").textContent;
    expect(summary).toContain("24시간에 50건 (최근 24시간 7건)");
    expect(summary).toContain("대기 1건 · 최근 24시간 성공 5건 · 실패 1건");
    expect(summary).toContain("발송됐을 수 있음");

    fireEvent.click(within(section).getByRole("button", { name: "수정" }));
    const dialog = await screen.findByRole("dialog");
    type(dialog, "#action-reason-input", "more");
    typePassword(dialog);
    for (const bad of ["", "0", "10001"]) {
      type(dialog, "#sms-limit", bad);
      expect(button(dialog, "저장").disabled).toBe(true);
    }
    type(dialog, "#sms-limit", "3a00");
    fireEvent.click(button(dialog, "저장"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.calls.find((c) => c.method === "PUT")?.body?.dailyLimit).toBe(300);
  });
});
