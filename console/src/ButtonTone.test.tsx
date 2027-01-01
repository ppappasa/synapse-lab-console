/// <reference types="vite/client" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// TEST-UI-043: both themes are shadcn/ui's neutral one (ADR-0064), and the console's older token
// names and button classes are gone.

// Vitest skips stylesheets (a `?raw` import of one is empty), so the tokens are read off disk;
// the suite always runs from the `console/` directory.
const css = readFileSync("src/styles/tokens.css", "utf8");

const sources = import.meta.glob<string>(["./**/*.tsx", "!./**/*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

function block(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, `${selector} block`).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf("\n}", start));
}

function tokens(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim());
  return out;
}

const themes = {
  light: tokens(block(":root")),
  // Dark mode states only what differs.
  dark: new Map([...tokens(block(":root")), ...tokens(block(".dark"))]),
};
type Theme = Map<string, string>;

/** Follows `var()` to the value a token ends at. */
function resolve(theme: Theme, name: string): string {
  const value = theme.get(name);
  expect(value, name).toBeTruthy();
  const next = /^var\((--[a-z0-9-]+)\)$/.exec(value!);
  return next ? resolve(theme, next[1]!) : value!;
}

/** Relative luminance of a `#rrggbb` or an opaque `oklch()` colour. */
function luminance(colour: string): number {
  const ok = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(colour);
  if (ok) {
    const [l, c, h] = [Number(ok[1]), Number(ok[2]), (Number(ok[3]) * Math.PI) / 180];
    const [a, b] = [c * Math.cos(h), c * Math.sin(h)];
    const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const [r, g, bl] = [
      4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
      -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
      -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
    ].map((v) => Math.min(1, Math.max(0, v)));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  }
  expect(colour).toMatch(/^#[0-9a-f]{6}$/);
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(colour.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(fg: string, bg: string): number {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe("Theme", () => {
  it("takes shadcn/ui's neutral values, unchanged", () => {
    expect(themes.light.get("--background")).toBe("oklch(1 0 0)");
    expect(themes.light.get("--primary")).toBe("oklch(0.205 0 0)");
    expect(themes.light.get("--muted-foreground")).toBe("oklch(0.556 0 0)");
    expect(themes.light.get("--destructive")).toBe("oklch(0.577 0.245 27.325)");
    expect(themes.dark.get("--background")).toBe("oklch(0.145 0 0)");
    expect(themes.dark.get("--primary")).toBe("oklch(0.922 0 0)");
    expect(themes.dark.get("--destructive")).toBe("oklch(0.704 0.191 22.216)");
  });

  it("is the only one: no older token or button class is defined or used anywhere", () => {
    // `--text-sm` and its like are the sizes of Tailwind, not the old text colours.
    const older = /--(surface|text(?!-(?:xs|sm|base|lg|xl|2xl|3xl):)|status|nav|confirm|btn|switch|overlay|tooltip|monolith)-|--accent-(primary|soft|ink)|--border-(default|strong|soft|faint)|--danger-|\bbtn-/;
    expect(css).not.toMatch(older);
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    for (const [file, text] of Object.entries(sources)) expect(text, file).not.toMatch(older);
  });

  it("marks the selected row of every list with the rail's grey face alone, with no bar", () => {
    expect(css).not.toContain("--row-bar");
    const rule = css.slice(css.indexOf(".ledger-row-selected {"), css.indexOf("}", css.indexOf(".ledger-row-selected {")));
    expect(rule).toContain("background-color: var(--sidebar-accent)");
    expect(rule).not.toContain("box-shadow");
  });

  it("keeps text readable: 4.5:1 on the sheet, and everywhere but light muted text on grey", () => {
    for (const [name, theme] of Object.entries(themes)) {
      const on = (fg: string, bg: string) => contrast(resolve(theme, fg), resolve(theme, bg));
      for (const [fg, bg] of [
        ["--foreground", "--background"],
        ["--foreground", "--muted"],
        ["--muted-foreground", "--background"],
        ["--primary-foreground", "--primary"],
        ["--secondary-foreground", "--secondary"],
        ["--destructive", "--background"],
      ] as const) {
        expect(on(fg, bg), `${fg} on ${bg} in ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // The owner kept shadcn/ui's grey here, knowing it falls short of 4.5:1 (ADR-0064).
    const { light, dark } = themes;
    expect(contrast(resolve(light, "--muted-foreground"), resolve(light, "--muted"))).toBeGreaterThan(4.3);
    expect(contrast(resolve(dark, "--muted-foreground"), resolve(dark, "--muted"))).toBeGreaterThanOrEqual(4.5);
  });
});

describe("Badges", () => {
  it("are the only pills: no pill tokens and no shared pill classes are left", () => {
    expect(css).not.toMatch(/--(pill|count)-/);
    for (const [file, text] of Object.entries(sources)) {
      expect(text, file).not.toMatch(/--(pill|count)-|_CHIP\b/);
    }
  });

  it("keep a grey badge visible on the grey face of a selected row", () => {
    expect(css).toMatch(
      /\.ledger-row-selected \[data-slot="badge"\]\[data-variant="secondary"\] \{\s*background-color: var\(--background\);/
    );
  });
});

describe("Buttons", () => {
  it("fills the sign-in button, the sign-out of the account page and every button that carries a decision out", () => {
    const account = sources["./components/AccountSettings.tsx"]!;
    const logout = account.slice(account.indexOf("onClick={() => void signOut()}"), account.indexOf("{t.common.logout}"));
    expect(logout).toContain('variant="default"');
    const app = sources["./App.tsx"]!;
    const login = app.slice(app.lastIndexOf("<BusyButton", app.indexOf("{t.login.submit}")), app.indexOf("{t.login.submit}"));
    expect(login).toContain('variant="default"');
    // The buttons that carry a decision out are shadcn/ui's filled default.
    for (const [file, label] of [
      ["ApprovalDesk", "{bulkLabel("],
      ["SignupReviewDetail", "{t.pending.approveConfirm}"],
      ["SkillVersionReview", "{t.reviews.approve}"],
    ] as const) {
      const text = sources[`./components/${file}.tsx`]!;
      expect(text.slice(0, text.indexOf(label)).split("<BusyButton").at(-1), label).toContain('variant="default"');
    }
    expect(sources["./components/ActionConfirmModal.tsx"]).toContain(
      'variant={destructive ? "destructive" : "default"}'
    );
  });
});

// TEST-UI-060: which variant a button takes (issue #155, ADR-0066).

/** Every element of one component in a source, from its opening tag to where it closes. */
function elements(source: string, name: string): string[] {
  const found: string[] = [];
  for (const m of source.matchAll(new RegExp(`<${name}\\b`, "g"))) {
    let depth = 0;
    let at = m.index + m[0].length;
    for (; at < source.length; at += 1) {
      const c = source[at];
      if (c === "{") depth += 1;
      else if (c === "}") depth -= 1;
      else if (c === ">" && depth === 0) break;
    }
    const end = source[at - 1] === "/" ? at + 1 : source.indexOf(`</${name}>`, at);
    found.push(source.slice(m.index, end));
  }
  return found;
}

const buttons = Object.entries(sources)
  .filter(([file]) => !file.startsWith("./components/ui/"))
  .flatMap(([file, text]) =>
    [...elements(text, "Button"), ...elements(text, "BusyButton")].map((element) => ({
      file: file.replace(/^\.\/(components\/)?|\.tsx$/g, ""),
      element,
    }))
  );

describe("Button variants", () => {
  it("are red only on a button that deletes", () => {
    const red = buttons
      .filter(({ element }) => element.includes('variant="destructive"'))
      .map(({ file, element }) => {
        const words = /<Trash2\b/.test(element) ? "trash icon" : /\{(\w+(?:\.\w+)+)\}/.exec(element)?.[1];
        return `${file}: ${words}`;
      })
      .sort();
    expect(red).toEqual([
      "App: t.users.delete",
      "FilterRuleSettings: trash icon",
      "FilterRuleSettings: trash icon",
      "GroupRequestDetail: t.pending.groupApproveDelete",
      "GroupsPanel: g.deleteGroup",
      "GroupsPanel: g.requestDeleteGroup",
      "GroupsPanel: trash icon",
      "HistoryPanel: t.history.deleteButton",
      "IntegrationCard: trash icon",
      "SkillDeletionDetail: t.reviews.deletionApprove",
      "SkillsPanel: t.skills.deleteSkill",
      "SmsSettings: trash icon",
      "TermsSettings: trash icon",
      "UserDeletionDetail: p.deletionApprove",
    ]);
    // A trash icon is never anything else.
    for (const { file, element } of buttons.filter((b) => /<Trash2\b/.test(b.element))) {
      expect(element, file).toContain('variant="destructive"');
    }
  });

  it("leave a confirmation red only when it deletes", () => {
    const red = Object.entries(sources)
      .flatMap(([file, text]) =>
        elements(text, "ActionConfirmModal").flatMap((element) => {
          const flag = /\n\s*destructive(=\{[^}]*\})?\n/.exec(element);
          return flag ? [`${file.replace(/^\.\/(components\/)?|\.tsx$/g, "")}: ${flag[1]?.slice(2, -1) ?? "always"}`] : [];
        })
      )
      .sort();
    expect(red).toEqual([
      "AccountReviewPanel: always",
      'App: modalAction.kind === "delete"',
      "FilterRuleSettings: modal.destructive",
      'GroupRequestDetail: modal === "approve-delete"',
      'GroupsPanel: confirmAction.kind === "delete" || confirmAction.kind === "request-delete"',
      "HistoryPanel: always",
      "IntegrationSettings: always",
      "PolicySettings: always",
      "SkillDeletionDetail: always",
      "SkillReviewPanel: always",
      'SkillsPanel: action.kind === "delete"',
      "SmsSettings: always",
      "TermsSettings: pendingModal.destructive",
      "UserDeletionDetail: always",
    ]);
  });

  it("are grey for a choice made inside a form, and outline for a toolbar filter", () => {
    expect(sources["./components/FilterMenu.tsx"]).toContain('variant={inForm ? "secondary" : "outline"}');
    const inForm = Object.entries(sources)
      .flatMap(([file, text]) =>
        elements(text, "FilterMenu")
          .filter((element) => /\n\s*inForm\n/.test(element))
          .map(() => file.replace(/^\.\/(components\/)?|\.tsx$/g, ""))
      )
      .sort();
    expect(inForm).toEqual([
      "App",
      "App",
      "FilterRuleSettings",
      "FilterRuleSettings",
      "InactivitySettings",
      "IntegrationSettings",
      "SessionSettings",
      "SmsSettings",
      "UserDeletionDetail",
      "signup/SignupPage",
    ]);
    const app = sources["./App.tsx"]!;
    const role = elements(app, "Button").find((element) => element.includes("{roleLabel(role, language)}"));
    expect(role).toContain('variant="secondary"');
    expect(role).toContain("aria-pressed={checked}");
  });
});
