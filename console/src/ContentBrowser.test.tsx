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
    expect(await screen.findByRole("heading", { level: 1, name: "스킬" })).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "관리 메뉴" });
    expect(within(nav).getByRole("button", { name: "스킬" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "스킬 화면 전환" })).toBeNull();
    expect((await card("a")).textContent).toContain("3명 설치");
  });

  it("leaves an administrator on the approvals, with the store one click away", async () => {
    render(<App client={client().api} initialAdmin={me({ roles: ["SYSTEM_ADMIN"] })} />);
    const nav = screen.getByRole("navigation", { name: "관리 메뉴" });
    expect(
      within(nav).getByRole("button", { name: /계정·그룹 결재/ }).getAttribute("aria-current")
    ).toBe("page");
    fireEvent.click(within(nav).getByRole("button", { name: "스킬" }));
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

  it("holds the page's place until the skill and then its text arrive", async () => {
    const c = client();
    let skillArrives!: () => void;
    let textArrives!: () => void;
    c.get.mockReturnValue(new Promise((r) => (skillArrives = () => r(detail() as never))));
    c.text.mockReturnValue(new Promise((r) => (textArrives = () => r("# 시작"))));
    await open(c);
    expect(await screen.findByRole("status", { name: "불러오는 중..." })).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    await act(async () => skillArrives());
    const panel = await screen.findByRole("tabpanel");
    expect(within(panel).getByRole("status", { name: "불러오는 중..." })).toBeTruthy();
    await waitFor(() => expect(c.text).toHaveBeenCalledTimes(1));
    await act(async () => textArrives());
    expect(await screen.findByRole("heading", { level: 2, name: "시작" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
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

// TEST-UI-058: reading and managing skills are two sides of one screen (ADR-0065).
describe("Reading and managing on one screen", () => {
  const managed = (id: string) => ({
    skill: {
      id,
      name: `skill-${id}`,
      ownerId: "o1",
      ownerLoginId: "owner",
      ownerName: "김소유",
      ownerStatus: "ACTIVE",
      status: "ACTIVE",
      version: 1,
      visibility: "org",
      allowedGroups: [],
      contributionPolicy: "open",
      stats: { ...stats, popularityRank: 1 },
      versionCount: 1,
      approvedVersionCount: 1,
      blockedVersionCount: 0,
      pendingVersionCount: 0,
    },
    versions: [],
  });
  function start(admin: Partial<AdminMeResponse> = { roles: ["SYSTEM_ADMIN"] }) {
    const c = client();
    const adminList = vi
      .spyOn(c.api, "listSkills")
      .mockResolvedValue({ items: [managed("a").skill, managed("z").skill] } as never);
    vi.spyOn(c.api, "getSkillSummary").mockResolvedValue({ total: 2, blockedVersions: 0 } as never);
    vi.spyOn(c.api, "getApprovalHistoryDetail").mockResolvedValue({ entries: [] } as never);
    const adminGet = vi
      .spyOn(c.api, "getSkillDetail")
      .mockImplementation(async (id) => managed(id) as never);
    render(<App client={c.api} initialAdmin={me(admin)} />);
    menu();
    return { ...c, adminList, adminGet };
  }
  const menu = () =>
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "관리 메뉴" })).getByRole("button", { name: "스킬" })
    );
  const side = () => within(screen.getByRole("group", { name: "스킬 화면 전환" }));
  const press = (name: "읽기" | "관리") => fireEvent.click(side().getByRole("button", { name }));
  const shown = () =>
    side().getAllByRole("button").find((b) => b.getAttribute("aria-pressed") === "true")?.textContent;
  const header = () => screen.findByTestId("inspector-header");
  const row = (id: string) => screen.findByRole("button", { name: `skill-${id}` });

  it("opens on 읽기, and switching reads no text", async () => {
    const { text, adminList } = start();
    await card("a");
    expect(shown()).toBe("읽기");
    expect(adminList).not.toHaveBeenCalled();
    press("관리");
    await row("z");
    press("읽기");
    await card("a");
    expect(text).not.toHaveBeenCalled();
  });

  it("offers the switch to a group leader but not to an auditor or a plain user", async () => {
    start({ leaderGroups: [{ id: "g", name: "설계팀" }] } as never);
    await card("a");
    expect(side().getAllByRole("button")).toHaveLength(2);
    cleanup();
    start({ roles: ["AUDITOR"] });
    await card("a");
    expect(screen.queryByRole("group", { name: "스킬 화면 전환" })).toBeNull();
  });

  it("reads a skill from its detail and comes back to that detail", async () => {
    const { text } = start();
    press("관리");
    fireEvent.click(await row("a"));
    fireEvent.click(await screen.findByRole("button", { name: "본문 읽기" }));
    await screen.findByRole("heading", { level: 2, name: "시작" });
    expect(shown()).toBe("읽기");
    expect(text).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "관리로 돌아가기" }));
    expect(within(await header()).getByText("skill-a")).toBeTruthy();
    expect(shown()).toBe("관리");
  });

  it("explains a managed skill that this account may not read, without widening the rule", async () => {
    const { get, text } = start();
    get.mockRejectedValue(new ApiClientError(404, { code: "not_found", message: "no" }));
    press("관리");
    fireEvent.click(await row("z"));
    fireEvent.click(await screen.findByRole("button", { name: "본문 읽기" }));
    expect(await screen.findByText("볼 수 없는 스킬입니다.")).toBeTruthy();
    expect(text).not.toHaveBeenCalled();
    expect(screen.getAllByRole("button", { name: "관리로 돌아가기" })).toHaveLength(2);
  });

  it("opens the detail of the skill being read, or only the list when it is not theirs", async () => {
    const { adminGet } = start();
    fireEvent.click(await card("a"));
    await screen.findByRole("heading", { level: 2, name: "시작" });
    press("관리");
    expect(within(await header()).getByText("skill-a")).toBeTruthy();

    press("읽기");
    fireEvent.click(await card("b"));
    await screen.findByRole("heading", { level: 2, name: "시작" });
    adminGet.mockRejectedValue(new ApiClientError(403, { code: "forbidden", message: "no" }));
    press("관리");
    await row("z");
    await waitFor(() => expect(screen.queryByTestId("inspector-header")).toBeNull());
    expect(screen.queryByText("스킬 상세 조회에 실패했습니다.")).toBeNull();
  });

  it("keeps each side as it was left, and starts afresh from the menu", async () => {
    const { list } = start();
    await card("a");
    const box = () => screen.getByRole<HTMLInputElement>("searchbox", { name: "스킬 이름 검색" });
    fireEvent.change(box(), { target: { value: "skill" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ q: "skill" })));
    press("관리");
    fireEvent.click(await row("z"));
    await header();
    press("읽기");
    await card("a");
    expect(box().value).toBe("skill");
    press("관리");
    expect(within(await header()).getByText("skill-z")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "그룹" }));
    menu();
    await card("a");
    expect(shown()).toBe("읽기");
    expect(box().value).toBe("");
    press("관리");
    await row("z");
    expect(screen.queryByTestId("inspector-header")).toBeNull();
  });

  it("follows the browser's back through both sides, and the settings return to the side they left", async () => {
    start();
    press("관리");
    fireEvent.click(await row("z"));
    fireEvent.click(await screen.findByRole("button", { name: "본문 읽기" }));
    await screen.findByRole("tabpanel");
    act(() => window.history.back());
    await waitFor(() => expect(shown()).toBe("관리"));
    expect(within(await header()).getByText("skill-z")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "설정" }));
    fireEvent.click(await screen.findByRole("button", { name: "설정 닫기" }));
    await row("z");
    expect(shown()).toBe("관리");
    act(() => window.history.back());
    await screen.findByTestId("settings-page");
  });
});
