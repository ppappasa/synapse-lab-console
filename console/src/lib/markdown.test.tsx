import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MarkdownBody, parseMarkdown, safeHref, stripFrontMatter } from "./markdown";

// TEST-UI-053: Markdown written by users is drawn without running or loading anything (ADR-0062).

afterEach(cleanup);

const show = (source: string) =>
  render(<MarkdownBody document={parseMarkdown(source, "doc")} />).container;

describe("Markdown safety", () => {
  it("shows raw HTML as the characters it was written with", () => {
    const box = show(
      '<script>window.x = 1</script>\n\n<iframe src="https://evil.example"></iframe>\n\nhi <img src=x onerror="alert(1)"> there'
    );
    expect(box.querySelector("script, iframe, img")).toBeNull();
    expect(box.textContent).toContain("<script>window.x = 1</script>");
    expect(box.textContent).toContain('<img src=x onerror="alert(1)">');
  });

  it("names an image and never loads it", () => {
    const box = show("![구조도](https://tracker.example/p.png)");
    expect(box.querySelector("img")).toBeNull();
    expect(screen.getByText("구조도")).toBeTruthy();
  });

  it("opens only http and https links", () => {
    const box = show(
      "[좋음](https://ok.example/a) [나쁨](javascript:alert(1)) [자료](data:text/html,x) [상대](../x.md)"
    );
    const links = [...box.querySelectorAll("a")];
    expect(links.map((a) => a.textContent)).toEqual(["좋음"]);
    expect(links[0]!.getAttribute("rel")).toContain("noopener");
    expect(box.textContent).toContain("나쁨");
    expect(safeHref("JaVaScRiPt:alert(1)")).toBeNull();
    expect(safeHref("java\nscript:alert(1)")).toBeNull();
    expect(safeHref("//evil.example")).toBeNull();
  });
});

describe("Markdown content", () => {
  it("leaves out the front matter and nothing else", () => {
    expect(stripFrontMatter("---\nname: a\n---\n# 제목")).toBe("# 제목");
    expect(stripFrontMatter("# 제목\n\n---\n\n끝")).toBe("# 제목\n\n---\n\n끝");
  });

  it("starts one level below the page title and lists the headings with their IDs", () => {
    const parsed = parseMarkdown("# 하나 `코드`\n\n## 둘 & 셋", "p");
    expect(parsed.headings).toEqual([
      { id: "p-0", text: "하나 코드", depth: 1 },
      { id: "p-1", text: "둘 & 셋", depth: 2 },
    ]);
    render(<MarkdownBody document={parsed} />);
    expect(screen.getByRole("heading", { level: 2 }).id).toBe("p-0");
    expect(screen.getByRole("heading", { level: 3 }).id).toBe("p-1");
  });

  it("draws lists, tasks, tables, quotes and code", () => {
    const box = show(
      "- 가\n- **나**\n\n3. 셋\n\n- [x] 끝남\n\n| 이름 | 값 |\n|---|---|\n| a | `b < c` |\n\n> 인용\n\n```sh\necho 1 && <x>\n```"
    );
    expect(box.querySelector("ul strong")!.textContent).toBe("나");
    expect(box.querySelector("ol")!.getAttribute("start")).toBe("3");
    expect(box.querySelector<HTMLInputElement>(".md-task input")!.checked).toBe(true);
    expect(box.querySelectorAll(".md-task input")).toHaveLength(1);
    expect(box.querySelector("td code")!.textContent).toBe("b < c");
    expect(box.querySelector("blockquote")!.textContent).toBe("인용");
    expect(box.querySelector("pre")!.textContent).toBe("echo 1 && <x>");
  });
});
