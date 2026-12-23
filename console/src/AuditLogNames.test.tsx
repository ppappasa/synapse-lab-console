import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { AdminApiClient, type AdminMeResponse } from "./lib/api-client";
import { json, signupsAsUserQueue } from "./testing/json";
import { withSession } from "./testing/session";

beforeEach(() => {
  vi.stubEnv("TZ", "Asia/Seoul");
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const ADMIN: AdminMeResponse = {
  id: "usr_admin",
  loginId: "console.admin",
  name: "Console Admin",
  roles: ["SYSTEM_ADMIN"],
  delegations: [],
  csrfToken: "csrf",
} as AdminMeResponse;

const ITEMS = [
  {
    id: "aud_named",
    createdAt: "2026-12-22T01:00:00Z",
    actorId: "usr_actor1",
    actorLoginId: "kim.admin",
    actorName: "김관리",
    action: "user.approve",
    category: "account",
    targetType: "user",
    targetId: "usr_target1",
    targetName: "lee.user",
    result: "SUCCESS",
  },
  {
    id: "aud_system",
    createdAt: "2026-12-22T00:30:00Z",
    action: "skill.version_auto_reject",
    category: "skill",
    targetType: "skill_version",
    targetId: "ver_one",
    result: "FAILURE",
  },
  {
    id: "aud_denied",
    createdAt: "2026-12-22T00:05:00Z",
    action: "entry.limit_reached",
    category: "login",
    targetType: "entry",
    targetId: "signup",
    result: "DENIED",
  },
  {
    id: "aud_revoked",
    createdAt: "2026-12-22T00:04:00Z",
    actorId: "usr_actor1",
    actorLoginId: "kim.admin",
    action: "auth.refresh_reuse_detected",
    category: "login",
    targetType: "session_family",
    targetId: "fam_one",
    result: "REVOKED",
  },
  {
    id: "aud_gone",
    createdAt: "2026-12-22T00:10:00Z",
    actorId: "usr_gone",
    action: "user.delete_request",
    category: "account",
    targetType: "user",
    targetId: "usr_gone",
    result: "SUCCESS",
  },
  {
    // 23:59:07 on the day before, in Seoul.
    id: "aud_old",
    createdAt: "2026-12-21T14:59:07Z",
    actorId: "usr_actor1",
    actorLoginId: "kim.admin",
    actorName: "김관리",
    action: "retired.thing",
    targetType: "server",
    result: "SUCCESS",
    metadata: {
      reason: "<b>정리</b>",
      lockedUntil: "2026-12-22T01:15:00Z",
      locked: false,
      ruleIds: ["rule_a", "rule_b"],
      after: { allow: ["x"] },
      skillId: null,
    },
  },
];

async function openAudit() {
  const calls: URLSearchParams[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url.startsWith("/admin/api/audit-logs")) {
      calls.push(new URL(url, "http://console").searchParams);
      return json({ items: ITEMS, total: ITEMS.length });
    }
    if (url.endsWith("/summary") && url.includes("/users/")) {
      return json({ total: 0, active: 0, revoked: 0, locked: 0 });
    }
    if (url.endsWith("/skills/summary")) {
      return json({ total: 0, approved: 0, versions: 0, blockedVersions: 0 });
    }
    if (url.includes("/approvals/summary")) return json({ pendingUsers: 0, pendingSkills: 0 });
    return json({ items: [] });
  });
  render(
    <App
      client={new AdminApiClient({ fetchImpl: withSession(signupsAsUserQueue(fetchImpl)) })}
      initialAdmin={ADMIN}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "감사 로그" }));
  await waitFor(() => expect(screen.getByText("사용자 승인")).toBeTruthy());
  return calls;
}

const rowOf = (action: string) =>
  screen
    .getAllByText(action)
    .map((el) => el.closest("tr"))
    .find((row) => row !== null)!;

describe("Audit log rows", () => {
  it("names the action, its category, the actor and the target, falling back to the internal ID", async () => {
    await openAudit();
    const heads = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(heads).toEqual(["시각", "행위", "구분", "행위자", "대상", "결과"]);
    const cells = (action: string) =>
      [...rowOf(action).querySelectorAll("td")].map((td) => td.textContent);
    // The actor reads as `name(loginId)`; an actor without a name is the login ID alone.
    expect(cells("사용자 승인")).toEqual([
      "10:00:00", "사용자 승인", "계정", "김관리(kim.admin)", "lee.user", "성공",
    ]);
    expect(cells("로그인 토큰 재사용으로 세션 종료")[3]).toBe("kim.admin");
    // The system acted: no actor. The target has no name: its ID as is.
    expect(cells("스킬 버전 자동 반려").slice(2, 5)).toEqual(["스킬", "-", "ver_one"]);
    // The account row is gone: the internal ID stays.
    expect(cells("사용자 폐기 신청").slice(3, 5)).toEqual(["usr_gone", "usr_gone"]);
    // A code no name or category covers is shown as it is.
    expect(cells("retired.thing")).toEqual([
      "23:59:07", "retired.thing", "-", "김관리(kim.admin)", "-", "성공",
    ]);
  });

  it("groups the rows by the reader's own day", async () => {
    await openAudit();
    const rows = [...rowOf("사용자 승인").closest("tbody")!.querySelectorAll("tr")];
    const days = rows.flatMap((row, i) =>
      row.querySelectorAll("td").length === 1 ? [[i, row.textContent]] : []
    );
    // 2026-12-21T14:59:07Z is still the 21st in Seoul, 2026-12-22T00:04Z the 22nd.
    expect(days).toEqual([
      [0, "2026-12-22"],
      [6, "2026-12-21"],
    ]);
  });

  it("keeps the internal IDs, the target type and the action code in the detail panel", async () => {
    await openAudit();
    fireEvent.click(rowOf("사용자 승인"));
    const detail = within(await screen.findByRole("region", { name: "누가 무엇을" }));
    for (const text of ["aud_named", "usr_actor1", "usr_target1", "user.approve", "user"]) {
      expect(detail.getByText(text)).toBeTruthy();
    }
    // Nothing was recorded with it.
    expect(screen.queryByRole("region", { name: "함께 기록된 값" })).toBeNull();
  });

  it("lists the recorded values as plain text, by name where there is one", async () => {
    await openAudit();
    fireEvent.click(rowOf("retired.thing"));
    const values = await screen.findByRole("region", { name: "함께 기록된 값" });
    const rows = [...values.querySelectorAll("dt")].map((dt) => [
      dt.textContent,
      dt.nextElementSibling!.textContent,
    ]);
    expect(rows).toEqual([
      ["사유", "<b>정리</b>"],
      ["잠금 해제 시각", "2026-12-22 10:15"],
      ["잠금", "아니요"],
      ["ruleIds", "rule_a, rule_b"],
      ["변경 후", JSON.stringify({ allow: ["x"] }, null, 2)],
    ]);
    expect(values.querySelector("b")).toBeNull();
  });

  it("narrows the list to one actor from the detail, and lifts that from the toolbar", async () => {
    const calls = await openAudit();
    fireEvent.click(rowOf("사용자 승인"));
    fireEvent.click(await screen.findByRole("button", { name: "이 행위자의 기록만 보기" }));
    await waitFor(() => expect(calls.at(-1)!.get("actor")).toBe("usr_actor1"));
    // Already narrowed to this actor, so the button has nothing left to do.
    expect(screen.queryByRole("button", { name: "이 행위자의 기록만 보기" })).toBeNull();
    const lift = screen.getByRole("button", { name: /행위자 조건 지우기/ });
    expect(lift.textContent).toContain("김관리(kim.admin)");
    fireEvent.click(lift);
    await waitFor(() => expect(calls.at(-1)!.has("actor")).toBe(false));
    expect(screen.queryByRole("button", { name: /행위자 조건 지우기/ })).toBeNull();

    // Nobody had signed in, so there is no actor to narrow to.
    fireEvent.click(rowOf("접수 제한 한도 도달"));
    await waitFor(() => expect(screen.getByText("aud_denied")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "이 행위자의 기록만 보기" })).toBeNull();
  });

  it("comes back with its filters and the open entry", async () => {
    const calls = await openAudit();
    fireEvent.click(rowOf("사용자 승인"));
    fireEvent.click(await screen.findByRole("button", { name: "이 행위자의 기록만 보기" }));
    await waitFor(() => expect(calls.at(-1)!.get("actor")).toBe("usr_actor1"));
    fireEvent.click(screen.getByRole("button", { name: "처리 이력" }));
    await waitFor(() => expect(screen.queryByText("aud_named")).toBeNull());
    window.history.back();
    await waitFor(() => expect(screen.getByText("aud_named")).toBeTruthy());
    expect(calls.at(-1)!.get("actor")).toBe("usr_actor1");
    expect(screen.getByRole("button", { name: /행위자 조건 지우기/ })).toBeTruthy();
  });

  it("shows the result as a badge: grey for success, outlined for denied or revoked, red for the rest", async () => {
    await openAudit();
    const badge = (action: string, label: string) => within(rowOf(action)).getByText(label);
    expect(badge("사용자 승인", "성공").dataset.variant).toBe("secondary");
    expect(badge("접수 제한 한도 도달", "거부").dataset.variant).toBe("outline");
    expect(badge("로그인 토큰 재사용으로 세션 종료", "철회").dataset.variant).toBe("outline");
    expect(badge("스킬 버전 자동 반려", "실패").dataset.variant).toBe("destructive");
  });
});
