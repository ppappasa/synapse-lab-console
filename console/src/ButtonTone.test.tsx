/// <reference types="vite/client" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// TEST-UI-043: both themes are shadcn/ui's neutral one (ADR-0064). The console's older token names
// point at it, and buttons not yet moved to `components/ui/` keep the shared `.btn-*` classes.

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

  it("points every older surface, border, text, selection and key colour at it, in both themes", () => {
    for (const [name, theme] of Object.entries(themes)) {
      const older = [...theme].filter(([token]) =>
        /^--(surface|border|text|nav|accent-(primary|soft|ink)|confirm|count|btn)-/.test(`${token}-`) &&
        !["--border", "--accent"].includes(token)
      );
      expect(older.length).toBeGreaterThanOrEqual(25);
      for (const [token, value] of older) {
        expect(value, `${token} in ${name}`).toMatch(/var\(--(?!surface|text|nav|status)/);
        // Neutral: no hue is left in any of them.
        if (value.startsWith("var(")) {
          expect(resolve(theme, token), `${token} in ${name}`).toMatch(/^oklch\([\d.]+ 0 0( \/ \d+%)?\)$/);
        }
      }
    }
  });

  it("marks the selected row of every list with the rail's grey face alone, with no bar", () => {
    expect(css).not.toContain("--row-bar");
    const rule = css.slice(css.indexOf(".ledger-row-selected {"), css.indexOf("}", css.indexOf(".ledger-row-selected {")));
    expect(rule).toContain("background-color: var(--nav-selected)");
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
        ["--status-ok", "--nav-selected"],
        ["--status-warn", "--nav-selected"],
        ["--status-danger", "--nav-selected"],
        ["--monolith-muted", "--monolith-bg"],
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

describe("Status words and icons", () => {
  it("use no green, orange or blue on the screens already moved: only red has a meaning", () => {
    for (const file of [
      "StatusIndicator",
      "SummaryHeaderStrip",
      "ListScreen",
      "GroupsPanel",
      "SkillsPanel",
      "DecisionFlow",
      "DecisionTimeline",
      "FailureBanner",
      "UserSearchInput",
      "CandidateSearchInput",
      "ConsoleDialog",
      "OneTimeValueDialog",
      "TempPasswordDialog",
      "AvatarPickerDialog",
      "ProfileEditDialog",
      "PasswordChangeDialog",
      "ContactVerificationDialog",
      "RecoveryRequestDetail",
      "SettingsList",
      "ToggleSwitch",
      "InfoTip",
      "HoverTip",
      "SegmentedControl",
      "PolicySettings",
      "RetentionSettings",
      "SessionSettings",
      "InactivitySettings",
      "ServerInfoSettings",
      "TwoFactorSettings",
      "DelegateSettings",
      "TermsSettings",
      "AccountSettings",
      "FilterRuleSettings",
      "IntegrationCard",
      "IntegrationSettings",
      "SmsSettings",
    ]) {
      expect(sources[`./components/${file}.tsx`], file).not.toMatch(/--status-|\bbtn-/);
    }
  });
});

describe("Button colour classes", () => {
  it("defines hover and pressed faces that skip disabled buttons", () => {
    for (const cls of ["btn-outline", "btn-primary", "btn-confirm", "btn-danger", "btn-danger-solid"]) {
      expect(css, `${cls} hover`).toContain(`.${cls}:hover:not(:disabled)`);
      expect(css, `${cls} pressed`).toContain(`.${cls}:active:not(:disabled)`);
      expect(css, `${cls} focus`).toContain(`.${cls}:focus-visible`);
    }
  });

  it("keeps the black important button for the account sign-out and the sign-in button alone; approvals and confirmations use the filled default of components/ui", () => {
    const black = Object.entries(sources)
      .filter(([, text]) => text.includes("btn-primary"))
      .map(([file]) => file)
      .sort();
    expect(black).toEqual(["./App.tsx"]);
    const account = sources["./components/AccountSettings.tsx"]!;
    const logout = account.slice(account.indexOf("onClick={() => void signOut()}"), account.indexOf("{t.common.logout}"));
    expect(logout).toContain('variant="default"');
    // In the console shell it is the sign-in button, once, and nothing else.
    const app = sources["./App.tsx"]!;
    expect(app.match(/btn-primary/g)).toHaveLength(1);
    const login = app.slice(app.indexOf("onClick={() => void handleLoginSubmit()}"), app.indexOf("{t.login.submit}"));
    expect(login).toContain("btn-primary");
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

  it("is used by every button, so none carries its own accent hover face", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    const own = Object.entries(sources)
      .filter(([, text]) => text.includes("hover:bg-[var(--accent-primary-hover)]"))
      .map(([file]) => file);
    expect(own).toEqual([]);
  });
});
