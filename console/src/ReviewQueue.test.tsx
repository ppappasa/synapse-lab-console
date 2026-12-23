import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { requestAfter } from "./components/useReviewQueue";
import { AdminApiClient, type AdminMeResponse } from "./lib/api-client";
import { formatQueueTime } from "./lib/datetime";
import { chooseSeveral } from "./testing/approval";
import { json, skillQueue, userQueue } from "./testing/json";
import { withSession } from "./testing/session";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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

const applicant = (login: string) => ({
  id: `usr_${login}`,
  loginId: login,
  name: `이름 ${login}`,
  department: "Engineering",
  status: "PENDING",
  version: 1,
  locked: false,
  skillAccess: true,
  resubmitted: false,
  roles: [],
  createdAt: "2026-12-01T00:00:00Z",
});

const request = (name: string) => ({
  skillId: `pkg_${name}`,
  skillName: name,
  versionId: `ver_${name}`,
  version: 1,
  ownerId: "usr_alice",
  ownerLoginId: "alice.dev",
  ownerName: "Alice",
  ownerStatus: "ACTIVE",
  isContribution: false,
  baseOutdated: false,
  requestKind: "NEW_SKILL",
  hasScripts: false,
  scanWarningCount: 0,
  requestedAt: "2026-12-02T00:00:00Z",
});

/** Three signups and three share requests; a decision takes its request off the queue. */
function open(decide: () => Response | Promise<Response> = () => new Response(null, { status: 204 })) {
  const calls: { method: string; url: string }[] = [];
  const state = {
    users: ["a.one", "b.two", "c.three"].map(applicant),
    skills: ["corp.one", "corp.two", "corp.three"].map(request),
    listFails: false,
  };
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url });
    if (method === "POST" && url !== "/admin/api/auth/reauth") {
      const response = await decide();
      if (response.ok) {
        state.users = state.users.filter((u) => !url.includes(`/${u.id}/`));
        state.skills = state.skills.filter((s) => !url.includes(`/${s.versionId}/`));
      }
      return response;
    }
    if (url.includes("/approvals/summary"))
      return json({ pendingUsers: state.users.length, pendingSkills: state.skills.length });
    if (state.listFails && url.includes("-queue")) return json({ code: "internal", message: "x" }, 500);
    if (url.includes("/user-queue")) return json(userQueue(state.users));
    if (url.includes("/skill-queue")) return json(skillQueue(state.skills));
    const user = state.users.find((u) => url === `/admin/api/users/${u.id}`);
    if (user) return json({ ...user, purpose: "", activeSessions: [], statusHistory: [] });
    const skill = state.skills.find((s) => url === `/admin/api/skills/${s.skillId}`);
    if (skill) {
      return json({
        skill: { id: skill.skillId, name: skill.skillName, ownerId: "usr_alice", ownerLoginId: "alice.dev", ownerName: "Alice", ownerStatus: "ACTIVE", status: "ACTIVE", version: 1 },
        versions: [
          {
            id: skill.versionId, status: "PENDING", isContribution: false, version: 1, bundleDigest: "d",
            archiveSha256: "a", compressedBytes: 1, description: "", createdAt: "2026-12-02T00:00:00Z",
            skills: [{ name: "guard", description: "", files: [{ path: "SKILL.md", size: 1, executable: false, classification: "text", sha256: "x" }] }],
          },
        ],
      });
    }
    return json({ items: [] });
  });
  render(<App client={new AdminApiClient({ fetchImpl: withSession(fetchImpl) })} initialAdmin={ADMIN} />);
  return { calls, state };
}

const heading = () => within(screen.getByTestId("inspector-header")).getByRole("heading").textContent;
const opened = (name: string) => waitFor(() => expect(heading()).toBe(name));
const pick = async (login: string) =>
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^이름 ${login}`) }));
const approve = () => fireEvent.click(screen.getByRole("button", { name: "승인 확정" }));

/** Lets the guard against a double click run out without waiting for it. */
function later() {
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + 1000);
}

// TEST-UI-055: both approval screens keep the queue beside the review and go through it in order.
describe("Approval queue beside the review", () => {
  it("asks for a request first, then opens the next after each decision, the one before after the last", async () => {
    open();
    await screen.findByText("b.two");
    expect(screen.getByText("검토할 요청을 고르세요")).toBeTruthy();
    expect(screen.getByText("승인하거나 반려하면 다음 요청이 이어서 열립니다.")).toBeTruthy();

    await pick("b.two");
    await opened("이름 b.two");
    approve();
    await opened("이름 c.three");
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "요청 검토" }));

    // The last one: the request before it opens.
    later();
    approve();
    await opened("이름 a.one");
    vi.restoreAllMocks();
    later();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000);
    approve();
    expect(await screen.findByText("목록에 검토할 요청이 없습니다")).toBeTruthy();
    expect(screen.queryByTestId("inspector-header")).toBeNull();
  });

  it("opens the next request after a rejection too", async () => {
    open();
    await pick("a.one");
    await opened("이름 a.one");
    fireEvent.click(screen.getByRole("button", { name: "반려 사유 입력" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("사유 (필수)"), { target: { value: "소속 확인 불가" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "반려 확정" }));
    await opened("이름 b.two");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays on the request when the server did not decide it", async () => {
    open(() => json({ code: "internal", message: "x" }, 500));
    await pick("a.one");
    await opened("이름 a.one");
    approve();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(heading()).toBe("이름 a.one");
    expect((screen.getByRole("button", { name: "승인 확정" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not let a double click decide the next request", async () => {
    const { calls } = open();
    await pick("a.one");
    await opened("이름 a.one");
    approve();
    await opened("이름 b.two");
    approve();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    later();
    approve();
    await opened("이름 c.three");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(2);
  });

  it("keeps a request picked by hand while the decision before it was on its way", async () => {
    let resolve: (r: Response) => void = () => {};
    const { state } = open(() => new Promise<Response>((r) => (resolve = r)));
    await pick("a.one");
    await opened("이름 a.one");
    approve();
    await pick("c.three");
    await opened("이름 c.three");
    resolve(new Response(null, { status: 204 }));
    await waitFor(() => expect(state.users).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText("a.one")).toBeNull());
    expect(heading()).toBe("이름 c.three");
  });

  it("says a confirmed decision went through when only the list failed to reload", async () => {
    const { state } = open();
    await pick("a.one");
    await opened("이름 a.one");
    state.listFails = true;
    approve();
    expect((await screen.findByRole("alert")).textContent).toContain("요청한 변경은 서버에 적용되었습니다");
  });

  it("reads the next share request's detail but never its files", async () => {
    const { calls } = open();
    fireEvent.click(screen.getByRole("button", { name: /^콘텐츠 결재/ }));
    fireEvent.click(await screen.findByRole("button", { name: "corp.one" }));
    await opened("corp.one");
    approve();
    await opened("corp.two");
    expect(screen.getByRole("button", { name: "guard/SKILL.md 열람" })).toBeTruthy();
    expect(calls.some((c) => c.url.includes("/files"))).toBe(false);
  });

  it("offers checkboxes only while choosing several, and drops the ticks at the end", async () => {
    open();
    await screen.findByText("a.one");
    expect(screen.queryByRole("checkbox")).toBeNull();
    chooseSeveral();
    fireEvent.click(screen.getByRole("checkbox", { name: "a.one 선택" }));
    expect(screen.getByRole("button", { name: "선택 승인 (1)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "선택 끝내기" }));
    expect(screen.queryByRole("checkbox")).toBeNull();
    chooseSeveral();
    expect(screen.getByRole("button", { name: "선택 승인 (0)" })).toBeTruthy();
  });

  it("comes back to the request and the filters left behind", async () => {
    open();
    await pick("b.two");
    await opened("이름 b.two");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "two" } });
    fireEvent.click(screen.getByRole("button", { name: "사용자" }));
    fireEvent.click(screen.getByRole("button", { name: /^계정·그룹 결재/ }));
    await opened("이름 b.two");
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("two");
  });
});

describe("The request after a decision", () => {
  const rows = (...keys: string[]) => keys.map((key) => ({ key }));
  it("is the following one still listed, else the one before, else the first", () => {
    expect(requestAfter("b", rows("a", "b", "c"), rows("a", "c"))?.key).toBe("c");
    expect(requestAfter("b", rows("a", "b", "c", "d"), rows("a", "d"))?.key).toBe("d");
    expect(requestAfter("c", rows("a", "b", "c"), rows("a", "b"))?.key).toBe("b");
    // The next page moved up into the place of the last one.
    expect(requestAfter("c", rows("a", "b", "c"), rows("a", "b", "x"))?.key).toBe("x");
    // Its page emptied, so the list is the page before: its last request is the nearest.
    expect(requestAfter("c", rows("c"), rows("a", "b"), true)?.key).toBe("b");
    expect(requestAfter("c", rows("c"), rows("x", "y"))?.key).toBe("x");
    expect(requestAfter("a", rows("a"), [])).toBeNull();
    // A reload that still lists it never opens it again.
    expect(requestAfter("a", rows("a"), rows("a"))).toBeNull();
  });
});

describe("Time in the queue", () => {
  it("leaves out this year, and gives the day alone for another", () => {
    const now = new Date(2026, 11, 23);
    expect(formatQueueTime(new Date(2026, 11, 2, 9, 5).toISOString(), now)).toBe("12-02 09:05");
    expect(formatQueueTime(new Date(2025, 11, 2, 9, 5).toISOString(), now)).toBe("2025-12-02");
    expect(formatQueueTime("not a date", now)).toBe("not a date");
  });
});
