// Browser back and forward move between the console's screens (issue #113).
import { StrictMode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { AdminApiClient, type AdminMeResponse } from "./lib/api-client";
import { json } from "./testing/json";
import { withSession } from "./testing/session";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const ADMIN: AdminMeResponse = {
  id: "usr_admin",
  loginId: "console.admin",
  name: "Console Admin",
  roles: ["SYSTEM_ADMIN"],
  delegations: [],
  csrfToken: "t",
};

const APPROVED = {
  id: "ush_1",
  targetType: "user",
  targetId: "usr_alice",
  targetDeleted: false,
  targetLoginId: "alice.kim",
  targetName: "Alice Kim",
  action: "APPROVED",
  actorId: "usr_admin",
  actorLoginId: "console.admin",
  createdAt: "2026-12-02T09:00:00Z",
};

const OLDER = { ...APPROVED, id: "ush_0", targetId: "usr_bob", targetLoginId: "bob.lee" };

const FLOW = {
  targetType: "user",
  targetId: "usr_alice",
  targetDeleted: false,
  name: "Alice Kim",
  version: 4,
  user: { loginId: "alice.kim", department: "Engineering", status: "ACTIVE" },
  entries: [
    {
      id: "ush_1",
      action: "APPROVED",
      actorLoginId: "console.admin",
      createdAt: "2026-12-02T09:00:00Z",
    },
  ],
};

const DETAIL = {
  id: "usr_alice",
  loginId: "alice.kim",
  name: "Alice Kim",
  department: "Engineering",
  purpose: "업무용",
  status: "ACTIVE",
  locked: false,
  version: 4,
  roles: [],
  activeSessions: [],
  skillAccess: true,
  createdAt: "2026-12-01T08:00:00Z",
  statusHistory: [],
  failedCount: 0,
  mustChangePassword: false,
};

const GROUP = {
  id: "grp_1",
  name: "프론트엔드팀",
  description: "웹 콘솔 개발",
  leader: null,
  memberCount: 1,
  skillCount: 1,
  isLeader: false,
  isMember: false,
  hasPendingDeletionRequest: false,
  status: "ACTIVE",
  version: 1,
  createdAt: "2026-12-16T00:00:00Z",
  updatedAt: "2026-12-16T00:00:00Z",
};

const GROUP_DETAIL = {
  group: GROUP,
  members: [
    {
      userId: "usr_alice",
      loginId: "alice.kim",
      name: "Alice Kim",
      isLeader: false,
      addedAt: "2026-12-16T00:01:00Z",
    },
  ],
  skills: [{ id: "pkg_1", name: "corp.guard", status: "ACTIVE" }],
};

const SKILL = {
  id: "pkg_1",
  name: "corp.guard",
  ownerId: "usr_alice",
  ownerLoginId: "alice.kim",
  ownerName: "Alice Kim",
  ownerStatus: "ACTIVE",
  status: "ACTIVE",
  version: 3,
  versionCount: 0,
  pendingVersionCount: 0,
  approvedVersionCount: 0,
  blockedVersionCount: 0,
  contributionPolicy: "owner_only",
  stats: { downloadCount: 0, installerCount: 0, recentInstallerCount: 0 },
  createdAt: "2026-12-01T00:00:00Z",
};

function fakeApi() {
  const calls: string[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    calls.push(url);
    if (url === "/admin/api/users/summary") {
      return json({ total: 1, active: 1, revoked: 0, locked: 0, deleted: 0 });
    }
    if (url.includes("/approvals/summary")) return json({ pendingUsers: 0 });
    if (url.includes("/approvals/history/user/")) return json(FLOW);
    if (url.includes("/approvals/history")) {
      return url.includes("cursor=")
        ? json({ items: [APPROVED], total: 51 })
        : json({
            items: Array.from({ length: 50 }, (_, i) => ({ ...OLDER, id: `ush_p${i}` })),
            nextCursor: "page-2",
            total: 51,
          });
    }
    if (url === "/admin/api/users/usr_alice") return json(DETAIL);
    if (url === "/admin/api/groups/summary") {
      return json({
        total: 1,
        active: 1,
        inactive: 0,
        leaderAssigned: 0,
        leaderUnassigned: 1,
        deletionPending: 0,
      });
    }
    if (url === "/admin/api/groups/grp_1") return json(GROUP_DETAIL);
    if (url.startsWith("/admin/api/groups/requests")) return json({ items: [] });
    if (url.startsWith("/admin/api/groups")) return json({ items: [GROUP] });
    if (url === "/admin/api/skills/summary") {
      return json({ total: 1, active: 1, disabled: 0, deleted: 0 });
    }
    if (url === "/admin/api/skills/pkg_1") return json({ skill: SKILL, versions: [] });
    if (url.startsWith("/admin/api/skills?")) return json({ items: [SKILL] });
    return json({ items: [] });
  });
  return { calls, client: new AdminApiClient({ fetchImpl: withSession(fetchImpl) }) };
}

function openApp() {
  const api = fakeApi();
  render(
    <StrictMode>
      <App client={api.client} initialAdmin={ADMIN} />
    </StrictMode>
  );
  return api;
}

function menu(name: string) {
  const nav = screen.getByRole("navigation", { name: "관리 메뉴" });
  fireEvent.click(within(nav).getByRole("button", { name }));
}

const title = (name: string) => screen.findByRole("heading", { name, level: 1 });

describe("Screen history (issue #113)", () => {
  it("returns to the list as it was left, and forward to the detail it had opened", async () => {
    const { calls } = openApp();
    menu("처리 이력");
    await title("처리 이력");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "alice" } });
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" });
    await waitFor(() => expect(calls.some((url) => url.includes("q=alice"))).toBe(true));
    fireEvent.click(await screen.findByRole("button", { name: "2페이지" }));
    fireEvent.click(await screen.findByText("(alice.kim)"));
    fireEvent.click(await screen.findByRole("button", { name: "사용자 상세로 이동" }));
    await title("사용자");
    await screen.findByRole("region", { name: "처리 흐름" });

    calls.length = 0;
    window.history.back();
    await title("처리 이력");
    // The search, the page and the chosen row come back, and the detail is read again.
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("alice");
    expect(await screen.findByRole("button", { name: "사용자 상세로 이동" })).toBeTruthy();
    await waitFor(() =>
      expect(calls.some((url) => url.includes("q=alice") && url.includes("cursor=page-2"))).toBe(
        true
      )
    );
    expect(screen.getByRole("button", { name: "2페이지" }).getAttribute("aria-current")).toBe("page");

    window.history.forward();
    await title("사용자");
    const flow = await screen.findByRole("region", { name: "처리 흐름" });
    expect(flow).toBeTruthy();
    expect(screen.getAllByText("Alice Kim").length).toBeGreaterThan(0);
  });

  it("keeps each menu and settings page as a step, without naming data in the history", async () => {
    openApp();
    await title("계정·그룹 결재");
    menu("처리 이력");
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "secret@corp" } });
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" });
    menu("감사 로그");
    await title("감사 로그");
    expect(JSON.stringify(window.history.state)).not.toContain("secret");

    fireEvent.click(screen.getByRole("button", { name: /^설정/ }));
    const settings = () => screen.getByTestId("settings-page");
    const heading = () => within(settings()).getByRole("heading", { level: 1 }).textContent;
    const first = heading();
    fireEvent.click(screen.getByRole("button", { name: "로그인 세션" }));
    await waitFor(() => expect(heading()).not.toBe(first));

    window.history.back();
    await waitFor(() => expect(heading()).toBe(first));
    window.history.back();
    await title("감사 로그");
    window.history.back();
    await title("처리 이력");
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("secret@corp");
    window.history.back();
    await title("계정·그룹 결재");
  });

  it("adds no step when the screen on display is chosen again", async () => {
    openApp();
    await title("계정·그룹 결재");
    menu("처리 이력");
    const steps = window.history.length;
    menu("처리 이력");
    expect(window.history.length).toBe(steps);
    window.history.back();
    await title("계정·그룹 결재");
  });

  it("comes back to the open group from a member or a skill, and forward to either", async () => {
    const { calls } = openApp();
    await title("계정·그룹 결재");
    menu("그룹");
    fireEvent.click(await screen.findByText("프론트엔드팀"));
    fireEvent.click(await screen.findByRole("button", { name: /\(alice\.kim\)$/ }));
    await title("사용자");
    await screen.findByRole("region", { name: "처리 흐름" });

    window.history.back();
    await title("그룹");
    // The group's detail is open again, with its own links.
    fireEvent.click(await screen.findByRole("button", { name: /corp\.guard/ }));
    await title("스킬");

    window.history.back();
    await title("그룹");
    expect(await screen.findByRole("button", { name: /\(alice\.kim\)$/ })).toBeTruthy();

    calls.length = 0;
    window.history.forward();
    await title("스킬");
    await waitFor(() => expect(calls).toContain("/admin/api/skills/pkg_1"));
    expect(await screen.findByRole("button", { name: "상세 닫기" })).toBeTruthy();
  });
});
