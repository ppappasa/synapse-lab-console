import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeBlock } from "@/components/ui/code-block";
import { fenceLanguage, fileLanguage } from "../lib/code-language";
import { MarkdownBody, parseMarkdown } from "../lib/markdown";
import { CodeCopyButton } from "./CodeCopyButton";
import { CodeText } from "./CodeText";

// TEST-UI-059: code is coloured by its language and stays the exact, inert text it was (ADR-0064).

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (text: string, language: string | null) =>
  render(
    <CodeBlock>
      <CodeText text={text} language={language} aria-label="code" />
    </CodeBlock>
  );
const coloured = (root: ParentNode = document) => root.querySelectorAll("[style*='--shiki-light']");
const lines = () =>
  [...document.querySelectorAll("[data-slot=code-block-line-content]")].map((l) =>
    l.textContent === "\n" ? "" : l.textContent
  );

describe("Code language", () => {
  it("comes from the file's ending, or the script line of a file without one", () => {
    expect(fileLanguage("skills/a/scripts/run.sh", "")).toBe("bash");
    expect(fileLanguage("skills/a/SKILL.MD", "")).toBe("markdown");
    expect(fileLanguage("skills/a/run", "#!/usr/bin/env python3\n")).toBe("python");
    expect(fileLanguage("skills/a/run", "#!/bin/sh\n")).toBe("bash");
    expect(fileLanguage("skills/a.sh/LICENSE", "text")).toBeNull();
    expect(fileLanguage("skills/a/data.bin", "")).toBeNull();
  });

  it("takes only listed names from a fence, whatever its author wrote", () => {
    expect(fenceLanguage("SH title=x")).toBe("bash");
    for (const name of [undefined, "", "constructor", "__proto__", "ansi", "cobol"]) {
      expect(fenceLanguage(name)).toBeNull();
    }
  });
});

describe("Code text", () => {
  it("is coloured without changing a character or making an element of it", async () => {
    const text = '#!/bin/sh\n# note\n\necho "<img src=x onerror=alert(1)>" | cat';
    show(text, "bash");
    expect(lines().join("\n")).toBe(text);
    await waitFor(() => expect(coloured().length).toBeGreaterThan(3));
    expect(lines().join("\n")).toBe(text);
    expect(document.querySelector("img")).toBeNull();
  });

  it("stays plain without a language, and when it is too long to colour", () => {
    show("echo hi", null);
    expect(screen.getByLabelText("code").textContent).toBe("echo hi");
    cleanup();
    for (const long of ["x\n".repeat(50_001), "x".repeat(2_001)]) {
      show(long, "bash");
      expect(screen.getByLabelText("code").textContent).toBe(long);
      expect(lines()).toEqual([]);
      cleanup();
    }
  });

  it("colours a fence of a known language in a document, and leaves the others plain", async () => {
    const source = "```sh\necho hi # a\n```\n\n```constructor\nconst a = 1\n```\n";
    render(<MarkdownBody document={parseMarkdown(source, "x")} />);
    const [known, unknown] = document.querySelectorAll("[data-slot=code-block]");
    await waitFor(() => expect(coloured(known).length).toBeGreaterThan(1));
    expect(coloured(unknown)).toHaveLength(0);
    expect(unknown!.querySelector("pre")!.textContent).toBe("const a = 1");
  });
});

describe("Copying code", () => {
  const press = () => fireEvent.click(screen.getByRole("button", { name: "코드 복사" }));

  it("copies the stored text and says so in the console's language", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const { unmount } = render(<CodeCopyButton value={"echo hi\n"} />);
    expect(screen.getByRole("status").textContent).toBe("");
    press();
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("복사했습니다"));
    expect(writeText).toHaveBeenCalledWith("echo hi\n");
    unmount();
    render(<CodeCopyButton value="x" lang="en" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Copied"));
  });

  it("says so when the browser offers no clipboard, as over plain HTTP", async () => {
    vi.stubGlobal("navigator", {});
    render(<CodeCopyButton value="x" />);
    press();
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("복사하지 못했습니다. 직접 선택해 주세요")
    );
  });
});
