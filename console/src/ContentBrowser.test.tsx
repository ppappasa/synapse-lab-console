import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { AdminApiClient, ApiClientError, type AdminMeResponse } from "./lib/api-client";

// TEST-UI-054: everyone who signs in can find and read shared skills in the console (ADR-0061).

const me = (over: Partial<AdminMeResponse> = {}): AdminMeResponse =>
  ({
    userId: "u1",
    loginId: "user1",
    name: "사용자",
    roles: [],
    delegations: [],
    leaderGroups: [],
    csrfToken: "c",
    ...over,
  }) as unknown as AdminMeResponse;

const stats = { downloadCount: 5, installerCount: 4, recentInstallerCount: 3 };
const owner = { id: "o1", loginId: "owner", name: "김소유" };
const skill = (id: string, over: object = {}) => ({
  id,
  name: `skill-${id}`,
  description: `설명 ${id}`,
  owner,
  ownerId: "o1",
  stats,
  visibility: "all",
  contributionPolicy: "open",
  createdAt: "2026-12-01T03:00:00Z",
  updatedAt: "2026-12-02T03:00:00Z",
  latestVersionId: "v2",
  latestVersionNumber: 2,
  ...over,
});
const version = (id: string, n: number, status = "ACTIVE") => ({
  id,
  skillId: "a",
  status,
  versionNumber: n,
  createdAt: "2026-12-02T03:00:00Z",
  releaseNotes: `변경 ${n}`,
  manifest: { description: "번들 설명" },
  publisher: owner,
  archiveSha256: "",
  bundleDigest: "",
  compressedBytes: 1,
});
const detail = (versions = [version("v1", 1), version("v2", 2), version("v3", 3, "BLOCKED")]) => ({
  ...skill("a"),
  canManage: false,
  versions,
});
const files = {
  versionId: "v2",
  skills: [
    {
      name: "a",
      files: [
        { path: "skills/a/SKILL.md", classification: "text", executable: false, size: 10 },
        { path: "skills/a/run.sh", classification: "text", executable: true, size: 10 },
        { path: "skills/a/logo.png", classification: "binary", executable: false, size: 10 },
      ],
    },
  ],
};

function client() {
  const api = new AdminApiClient({
    fetchImpl: vi.fn(async () => new Response("{}", { status: 200 })) as unknown as typeof fetch,
  });
  const list = vi
    .spyOn(api, "listContentSkills")
    .mockResolvedValue({ items: [skill("a"), skill("b")], nextCursor: null } as never);
  const get = vi.spyOn(api, "getContentSkill").mockResolvedValue(detail() as never);
  vi.spyOn(api, "getContentSkillFiles").mockResolvedValue(files as never);
  const text = vi
    .spyOn(api, "getContentSkillFile")
    .mockImplementation(async (_s, _v, path) =>
      path.endsWith("SKILL.md") ? "---\nname: a\n---\n# 시작\n\n본문 글\n\n## 다음\n\n끝" : "echo hi"
    );
  return { api, list, get, text };
}

const card = (id: string) => screen.findByRole("button", { name: new RegExp(`skill-${id}`) });

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Content store", () => {
  it("is the first screen of a plain user, who is not offered skill administration", async () => {
    render(<App client={client().api} initialAdmin={me()} />);
    expect(await screen.findByRole("heading", { level: 1, name: "둘러보기" })).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "관리 메뉴" });
    expect(within(nav).getByRole("button", { name: /둘러보기/ })).toBeTruthy();
    expect(within(nav).queryByRole("button", { name: /^스킬/ })).toBeNull();
    expect((await card("a")).textContent).toContain("3명 설치");
  });

  it("leaves an administrator on the approvals, with the store one click away", async () => {
    render(<App client={client().api} initialAdmin={me({ roles: ["SYSTEM_ADMIN"] })} />);
    const nav = screen.getByRole("navigation", { name: "관리 메뉴" });
    expect(
      within(nav).getByRole("button", { name: /계정·그룹 결재/ }).getAttribute("aria-current")
    ).toBe("page");
    fireEvent.click(within(nav).getByRole("button", { name: /둘러보기/ }));
    expect(await card("a")).toBeTruthy();
  });

  it("searches on Enter but not while Korean is being composed, and clears", async () => {
    const { api, list } = client();
    render(<App client={api} initialAdmin={me()} />);
    await card("a");
    const box = screen.getByRole("searchbox", { name: "스킬 이름 검색" });
    fireEvent.change(box, { target: { value: "없음" } });
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    expect(list).toHaveBeenCalledTimes(1);
    list.mockResolvedValueOnce({ items: [], nextCursor: null } as never);
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.click(await screen.findByRole("button", { name: "검색 지우기" }));
    expect(list.mock.calls[1]![0]).toMatchObject({ q: "없음", sort: "recent" });
    await card("a");
    expect(list.mock.calls[2]![0]).toMatchObject({ q: "" });
  });

  it("adds the next page without repeating a skill", async () => {
    const { api, list } = client();
    list.mockResolvedValueOnce({ items: [skill("a")], nextCursor: "n1" } as never);
    render(<App client={api} initialAdmin={me()} />);
    fireEvent.click(await screen.findByRole("button", { name: "더 보기" }));
    await card("b");
    expect(list.mock.calls[1]![0]).toMatchObject({ cursor: "n1" });
    expect(screen.getAllByRole("button", { name: /skill-a/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "더 보기" })).toBeNull();
  });

  it("says so when skill access is switched off", async () => {
    const { api, list } = client();
    list.mockRejectedValue(
      new ApiClientError(403, { code: "skill_access_denied", message: "no" })
    );
    render(<App client={api} initialAdmin={me()} />);
    expect(await screen.findByText("스킬을 볼 수 없는 계정입니다.")).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
});

describe("Reading a skill", () => {
  async function open(c = client()) {
    render(<App client={c.api} initialAdmin={me()} />);
    fireEvent.click(await card("a"));
    return c;
  }

  it("reads the newest approved version, with its contents, and the raw text on request", async () => {
    const { text } = await open();
    expect(await screen.findByRole("heading", { level: 2, name: "시작" })).toBeTruthy();
    expect(text).toHaveBeenCalledTimes(1);
    expect(text).toHaveBeenCalledWith("a", "v2", "skills/a/SKILL.md");
    expect(within(screen.getByRole("navigation", { name: "목차" })).getByText("다음")).toBeTruthy();
    expect(screen.getByText("본문이나 파일을 열면 열람 기록이 남습니다.")).toBeTruthy();
    fireEvent.click(screen.getByText("원문"));
    expect(screen.getByLabelText("skills/a/SKILL.md").textContent).toContain("name: a");
    // Switching the view is not another reading.
    expect(text).toHaveBeenCalledTimes(1);
  });

  it("opens a file only when chosen, and never a binary one", async () => {
    const { text } = await open();
    await screen.findByRole("heading", { level: 2, name: "시작" });
    fireEvent.click(screen.getByRole("tab", { name: "파일 3" }));
    expect(text).toHaveBeenCalledTimes(1);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /logo\.png/ }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /run\.sh/ }));
    expect((await screen.findByLabelText("skills/a/run.sh")).textContent).toBe("echo hi");
    expect(text).toHaveBeenLastCalledWith("a", "v2", "skills/a/run.sh");
  });

  it("lists the versions and marks the blocked one", async () => {
    await open();
    await screen.findByRole("heading", { level: 2, name: "시작" });
    fireEvent.click(screen.getByRole("tab", { name: "버전 이력" }));
    const rows = within(screen.getByRole("tabpanel")).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent!.slice(0, 4))).toEqual(["버전 3", "버전 2", "버전 1"]);
    expect(rows[0]!.textContent).toContain("차단됨");
    expect(rows[1]!.textContent).toContain("현재 버전");
  });

  it("asks for no text when every version is blocked", async () => {
    const c = client();
    c.get.mockResolvedValue(detail([version("v1", 1, "BLOCKED")]) as never);
    await open(c);
    expect(await screen.findByText("지금은 읽을 수 없는 스킬입니다.")).toBeTruthy();
    expect(c.text).not.toHaveBeenCalled();
  });

  it("goes back to the list as it was with the browser's back, without loading it again", async () => {
    const { list } = await open();
    await screen.findByRole("heading", { level: 2, name: "시작" });
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole("tabpanel")).toBeNull());
    expect(document.activeElement).toBe(await card("a"));
    expect(list).toHaveBeenCalledTimes(1);
  });
});
