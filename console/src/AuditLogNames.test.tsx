import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { AdminApiClient, type AdminMeResponse } from "./lib/api-client";
import { json, signupsAsUserQueue } from "./testing/json";
import { withSession } from "./testing/session";

afterEach(() => {
  cleanup();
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
    targetType: "user",
    targetId: "usr_target1",
    targetName: "lee.user",
    result: "SUCCESS",
  },
  {
    id: "aud_system",
    createdAt: "2026-12-22T00:30:00Z",
    action: "skill.version_auto_reject",
    targetType: "skill_version",
    targetId: "ver_one",
    result: "FAILURE",
  },
  {
    id: "aud_denied",
    createdAt: "2026-12-22T00:05:00Z",
    action: "entry.limit_reached",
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
    targetType: "session_family",
    targetId: "fam_one",
    result: "REVOKED",
  },
  {
    id: "aud_gone",
    createdAt: "2026-12-22T00:10:00Z",
    actorId: "usr_gone",
    action: "user.delete_request",
    targetType: "user",
    targetId: "usr_gone",
    result: "SUCCESS",
  },
];

async function openAudit() {
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url.startsWith("/admin/api/audit-logs")) return json({ items: ITEMS, total: ITEMS.length });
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
  await waitFor(() => expect(screen.getByText("user.approve")).toBeTruthy());
}

describe("Audit log actor, target and name", () => {
  it("names the actor and the target in their own columns, falling back to the internal ID", async () => {
    await openAudit();
    const named = screen.getByText("user.approve").closest("tr")!;
    // The actor reads as `name(loginId)`; an actor without a name is the login ID alone.
    expect(within(named).getByText("김관리").closest("td")!.textContent).toBe("김관리(kim.admin)");
    const revoked = screen.getByText("auth.refresh_reuse_detected").closest("tr")!;
    expect(within(revoked).getByText("kim.admin")).toBeTruthy();
    expect(within(named).getByText("user")).toBeTruthy();
    expect(within(named).getByText("lee.user")).toBeTruthy();
    expect(within(named).queryByText("usr_actor1")).toBeNull();
    expect(within(named).queryByText("usr_target1")).toBeNull();

    // The system acted: no actor. The target has no name: its ID as is.
    const system = screen.getByText("skill.version_auto_reject").closest("tr")!;
    expect(within(system).getByText("-")).toBeTruthy();
    expect(within(system).getByText("skill_version")).toBeTruthy();
    expect(within(system).getByText("ver_one")).toBeTruthy();

    // The account row is gone: the internal ID stays.
    const gone = screen.getByText("user.delete_request").closest("tr")!;
    // Once as the actor and once as the name.
    expect(within(gone).getAllByText("usr_gone")).toHaveLength(2);
  });

  it("has a Name column after Target and no icon before the action", async () => {
    await openAudit();
    const heads = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(heads).toEqual(["시각", "행위", "행위자", "대상", "이름", "결과"]);
    const row = screen.getByText("user.approve").closest("tr")!;
    expect(within(row).getByText("user.approve").querySelector("svg")).toBeNull();
    expect(row.querySelector("td:nth-child(2) svg")).toBeNull();
  });

  it("keeps the internal IDs in the detail panel under the login IDs", async () => {
    await openAudit();
    fireEvent.click(screen.getByText("user.approve").closest("tr")!);
    await waitFor(() => expect(screen.getByText("aud_named")).toBeTruthy());
    expect(screen.getByText("usr_actor1")).toBeTruthy();
    expect(screen.getByText("usr_target1")).toBeTruthy();
  });

  it("shows the result as a pill: green for success, orange for denied or revoked, red for the rest", async () => {
    await openAudit();
    const pill = (action: string, label: string) =>
      within(screen.getByText(action).closest("tr")!).getByText(label);
    const ok = pill("user.approve", "성공");
    expect(ok.className).toContain("rounded-full");
    expect(ok.className).toContain("--pill-ok-");
    expect(pill("entry.limit_reached", "거부").className).toContain("--pill-warn-");
    expect(pill("auth.refresh_reuse_detected", "철회").className).toContain("--pill-warn-");
    expect(pill("skill.version_auto_reject", "실패").className).toContain("--pill-danger-");
  });
});
