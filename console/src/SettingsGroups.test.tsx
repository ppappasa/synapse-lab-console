import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsNav, type SettingsSection } from "./components/SettingsNav";

afterEach(cleanup);

function renderNav(sections: SettingsSection[], collapsed = false) {
  const onSelect = vi.fn();
  render(
    <SettingsNav
      sections={sections}
      active="account"
      collapsed={collapsed}
      onSelect={onSelect}
      onBack={() => {}}
    />
  );
  return { onSelect, nav: screen.getByRole("navigation", { name: "설정 메뉴" }) };
}

describe("Settings menu groups", () => {
  it("lists the pages under their subtitles in the group order, whatever order they are given in", () => {
    const { nav } = renderNav([
      "server",
      "integrations",
      "twoFactor",
      "policy",
      "session",
      "account",
      "filterRules",
      "retention",
      "delegates",
      "terms",
      "inactivity",
      "display",
    ]);
    const groups = within(nav).getAllByRole("group");
    expect(
      groups.map((g) => [
        g.getAttribute("aria-labelledby") && document.getElementById(g.getAttribute("aria-labelledby")!)?.textContent,
        within(g)
          .getAllByRole("button")
          .map((b) => b.textContent),
      ])
    ).toEqual([
      ["내 설정", ["계정", "콘솔 표시", "로그인 세션"]],
      ["사용자·승인 운영", ["접근 정책", "약관 관리", "계정 비활성화", "대리 승인"]],
      ["보안", ["인증", "필터 규칙"]],
      ["서버 운영", ["연동", "데이터 보존", "서버 정보"]],
    ]);
  });

  it("shows the subtitle even when the group has one page, and none for a group with no page", () => {
    const { nav } = renderNav(["account", "filterRules"]);
    const groups = within(nav).getAllByRole("group");
    expect(groups).toHaveLength(2);
    expect(within(nav).getByText("내 설정")).toBeTruthy();
    expect(within(nav).getByText("보안")).toBeTruthy();
    expect(within(nav).queryByText("사용자·승인 운영")).toBeNull();
    expect(within(nav).queryByText("서버 운영")).toBeNull();
  });

  it("shows only the subtitle of ordinary pages for an account that may open the personal pages only", () => {
    const { nav } = renderNav(["account", "display", "session"]);
    expect(within(nav).getAllByRole("group")).toHaveLength(1);
    expect(within(nav).getByText("내 설정")).toBeTruthy();
  });

  it("keeps the folded rail as it is: icons only, no subtitle text and no divider", () => {
    const { nav } = renderNav(["account", "policy"], true);
    for (const g of within(nav).getAllByRole("group")) {
      const title = document.getElementById(g.getAttribute("aria-labelledby")!)!;
      expect(title.className).toContain("sr-only");
    }
    expect(nav.querySelector("hr, [role='separator']")).toBeNull();
  });

  it("selects a page by its button", () => {
    const { nav, onSelect } = renderNav(["account", "policy"]);
    fireEvent.click(within(nav).getByRole("button", { name: "접근 정책" }));
    expect(onSelect).toHaveBeenCalledWith("policy");
  });
});
