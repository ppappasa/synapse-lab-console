---
name: ui-admin-custom
description: Admin console UI engineering and design rules for Synapse Lab Console (React 19, TypeScript, Vite, Tailwind CSS 4, Proposal 1 Anthropic governance ledger + Orca inline status icons, desktop-only responsive 3-pane shell, Korean IME handling, strict CSP, and cookie+CSRF API client). Use when creating, editing, or reviewing console screens, components, styles, forms, tables, or frontend tests.
metadata:
  origin: synapse-lab-console
---

# Synapse Lab Console UI Guidelines

The admin console (`/console`) is an embedded static React SPA served directly by the Rust binary (`docs/architecture.md` §4.3, §4.6). Its finalized visual direction is **Proposal 1 (`ui-design-anthropic` precision governance ledger + Orca inline status icons)** as specified in `docs/design-console.md`. All UI work must operate within internal desktop web administration and strict air-gapped / intranet CSP rules.

## When to Activate

- Building, styling, or reviewing anything under `console/`
- Implementing forms, ledger tables, right-hand inspectors, approval dialogs, audit log views, or skill plaintext viewers
- Configuring Vite build output, local fonts, or CSP headers for `/console`

## 1. Tech Stack & Packaging Rules

- **Stack**: React 19 + TypeScript (strict) + Vite + Tailwind CSS 4 + shadcn/ui parts (`console/src/components/ui/`, Base UI edition, ADR-0064).
- **shadcn/ui wins over any older rule below** (ADR-0064): compose the parts in `components/ui/` and never edit them; use the theme names (`bg-background`, `text-muted-foreground`), `Badge` variants (`secondary` new or positive, `outline` change or information, `destructive` removal, refusal or secret-scan warning) and `Button` variants (`default` carries out what the screen, dialog or form is for, `destructive` deletes, `secondary` chooses a value inside a form, `outline` otherwise; ADR-0066). A width the user can change is a `ResizablePanelGroup` with a `ResizableHandle` (no `withHandle` grip), and its panels have no transition while dragged. Keep `CSPProvider disableStyleElements` in both entry points. A list screen is built from `components/ListScreen.tsx`, a popup from `ConsoleDialog`, and a button with a busy state is `BusyButton` with a `variant` (never `buttonVariants()` as its `className`). Status words and icons are neutral, red only for a negative state. Every screen is moved: the older tokens (`--surface-*`, `--text-*`, `--status-*`) and `.btn-*` classes are deleted, never bring them back. While a card list or a reading page loads, show `Skeleton`s in the frame and layout of what is coming.
- **Adding a part**: `npx shadcn@<pinned version> add <name>` in `console/`, then check that it brought no font, no external URL and no unlisted dependency.
- **Icons**: `lucide-react` exclusively (`14px`, strokeWidth `2`–`2.2` for inline status indicators; `16px` for rail navigation).
- **Zero external network dependencies**:
  - Never load CDN scripts, external stylesheets, or Google Fonts.
  - Use local Pretendard font stack (`"Pretendard", -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Segoe UI", sans-serif`) and bundle font files + licenses locally when shipping custom fonts.
- **Single-binary embedding**: Build to static assets (`console/dist/`) served by Rust with SPA fallback for `/console/*` routes.

## 2. Proposal 1 Visual & Desktop Responsive Rules (`docs/design-console.md`)

- **Desktop browser only (never mobile vertical stack)**:
  - `>= 1440px`: `232px` expanded left rail + fluid ledger table (`minmax(0, 1fr)`) + `330px` right inspector.
  - `1200px–1439px`: `220px` expanded left rail + fluid ledger table + `310px` right inspector.
  - `1024px–1199px`: Left rail is always the **`40px` strip** (only a `>>` icon; the full rail floats over the page on hover/focus; no fold button, issue #63). The settings rail keeps a `62px` icon-only rail here + fluid ledger table (horizontal scroll allowed) + `280px` right inspector.
  - The two approval screens are a queue (`340px`, `300px` below `1200px`) beside a review instead of a ledger and an inspector: build on `ApprovalDesk`, `ReviewPane`, `useReviewQueue` and the parts in `components/ui/` (`docs/design-console.md` §3.1).
  - Row-oriented forms (`settings`): hide inspector and constrain sheet body to `max-w-[720px]`.
- **Tokens only (`console/src/styles/tokens.css`)**:
  - Never hardcode hex/rgb values in TSX components; use the theme's Tailwind names (`bg-background`, `bg-muted`, `text-muted-foreground`, `border`, `text-destructive`).
  - A selected row or menu item is the grey face `--sidebar-accent` alone, with no bar (ADR-0063).
  - The kind of a request, the state or detail of a row and the waiting count are `Badge`s from `components/ui/badge` (ADR-0064; meanings in `components/badge-variant.ts`): `secondary` new or positive, `outline` a change, a wait or plain information, `destructive` a removal, a refusal or a security warning, `default` the waiting count only. Never hand-write a pill.
  - Button colours, hover and pressed faces come from the `Button` variant. `default` (filled) carries out what the screen, dialog or form is for (sign in, approve, confirm, save, create, add, and the sign-out of 설정 > 계정). `destructive` is for deletion alone, trash icons and the confirm button of a deleting dialog included (`ActionConfirmModal destructive`); rejecting, disabling, blocking and excluding are `outline`. `secondary` is a choice inside an entry form (`FilterMenu inForm`, role buttons). Other buttons with words are `outline`; icon-only buttons and menu or tree items stay `ghost`. Never write per-button colours (ADR-0066).
- **Light & dark mode**: Every screen, code viewer, modal, and inspector must work cleanly in both modes.
- **Orca inline status icon language**:
  - Always place a `14px` `lucide-react` status icon inline before entity identifiers and status labels:
    - `PENDING` → `Clock` (grey)
    - `ACTIVE` → `CheckCircle2` (grey)
    - `LOCKED` → `Lock` (red)
    - `REVOKED` / `REJECTED` → `Ban` (red)
    - `BLOCKED` → `OctagonAlert` (red)
    - Encrypted skill bundle → `Lock` (grey)
    - Executable script present → `Terminal` (grey)
    - HPKE key issuance audit → `KeyRound` (grey)
- **Enterprise governance shell**:
  - Left rail: brand mark, grouped navigation (`결재` / `콘텐츠` / `운영` / `기록`; see `docs/design-console.md` §3), bottom admin session footer with theme toggle & logout.
  - Main sheet: page header (`h1` + one-line description + optional secondary bulk action), unified 4-column telemetry ribbon (no shadowed KPI cards), toolbar (search with IME guard + status filter), and split ledger + right inspector.
- **Copy & motion discipline**:
  - No ALL-CAPS eyebrow labels, no decorative em-dashes (`—`), no trailing `→` arrows on buttons, no `01/02/03` numbering for non-sequential items.
  - Plain active Korean verbs consistent across button, dialog, and failure notice.
  - Notices appear only for failures (`FailureBanner` at the top of the sheet, closed by its X): a title saying what was not done, then one to three lines with the reason and what to do (`describeFailure`). Success is never announced; the reloaded screen shows it.
  - No page-load reveal animations or card hover lift; only minimal interactive transitions (`160ms` rail width change at the breakpoint, row selection) respecting `prefers-reduced-motion: reduce`.
- **Risky actions** (reject, disable, delete, block version): mandatory reason before confirm is enabled; only deletion takes the `destructive` variant.
- **No premature optimistic copy**: Never display "승인했습니다", "삭제했습니다", "철회했습니다", "차단했습니다" before the server confirms the result. Lock buttons while pending and show `BusyButton` (a turning circle in front of the unchanged label, still under reduced motion), then render confirmed server state or explicit error.
- **Exclude desktop-app-only rules**: Do not replicate Electron titlebars, shortcut badges, SSH latency indicators, or worktree sidebars.

## 3. Components & Korean IME

- Keep shared primitives cleanly separated under `console/src/components/` (e.g., `ActionConfirmModal.tsx`, `StatusIndicator.tsx`).
- Korean composition handling (`console/src/lib/ime.ts`) must be used by every `input` and `textarea` so Enter/Escape never prematurely submit or corrupt Hangul composition.
- Any library that injects runtime `<style>` tags (dialogs, toasts) must be checked against the production CSP.
- **One control per kind of choice** (user decision, 2026-12-10). Reuse the existing component instead of a native or new one, so the same choice looks and behaves the same everywhere:
  - Picking one value from a list (filters, settings values such as the console language, a field's type): `FilterMenu` (`emphasizeChange={false}` for a setting; `disabled` for a read-only view). Never a native `<select>`.
  - Turning something on or off: `ToggleSwitch`.
  - Picking one of two or three values that should all be in view, including ones that cannot be chosen yet: `SegmentedControl` (설정 > 인증의 본인 확인 방법, the language switch of the login and open screens; user decision, 2026-12-21). Say why a segment is off in text beside it.
  - Explaining a control: `InfoTip`, a `? label` button (question-mark icon and a short label such as `필터 동작`) beside the heading of what it explains. Pressing it opens a light card below with a title and the text; pressing again, Escape or a click elsewhere closes it. No hover bubbles, `title` tooltips or extra legend boxes. The card is drawn on the top layer so no pane cuts it.
  - Deleting one row inside a form: a `Trash2` icon button with an `aria-label`, not a text button.

## 4. Security & CSP Rules in the Console

- **Strict CSP**:
  - `script-src 'self'` — zero inline scripts in built HTML. Verify built `console/dist/index.html` and CSS assets with `npm --prefix console run check:csp`.
  - Verify no external `http://` or `https://` URLs exist in built HTML or CSS.
- **Plaintext rendering (XSS defense)**:
  - Render all user-submitted fields (`name`, `department`, `purpose`, `reason`, skill descriptions, script contents) strictly as **plain text**. Never use `dangerouslySetInnerHTML` for untrusted content. The one exception to plain text is the content reading page, which draws Markdown through `lib/markdown.tsx` (React elements, no HTML, images or unsafe links, ADR-0062).
  - Skill file/script inspection must render as plain text in a `CodeBlock` through `CodeText`, which colours only the languages and sizes of `lib/code-language.ts`, with explicit notice that the view is audit-logged.
- **Cookie + CSRF API client**:
  - Use generated TypeScript types from `contract/openapi.json` (never hand-duplicate API DTOs).
  - Send `credentials: "same-origin"` and attach `X-CSRF-Token` (obtained from `GET /admin/api/auth/me`) on all non-GET requests.
  - Send `version` on all mutating user/skill/settings requests and handle `409` conflict cleanly by reloading and notifying the admin.
  - Prompt password re-authentication (`POST /admin/api/auth/reauth`) before `DELETE /users/{id}`, `PUT /users/{id}/roles`, and `DELETE /skills/{id}`.
  - Enforce mandatory `reason` input before enabling submit on reject, revoke, delete, version block, and share revoke dialogs.
  - Handle temporary password display (`password-reset`) as a **one-time reveal** in a dialog closed by hand (`TempPasswordDialog`), with explicit copy button and no client-side persistence.

## 5. Verification Checklist

Before completing any console task:
- [ ] `npm --prefix console run typecheck`, `npm --prefix console test`, `npm --prefix console run build`, and `npm --prefix console run check:csp` all pass.
- [ ] Generated API types match `contract/openapi.json`.
- [ ] Zero hardcoded hex/rgb colors in TSX, zero external URLs/CDNs, zero `dangerouslySetInnerHTML`.
- [ ] Korean IME composition tested on search inputs and reason forms.
- [ ] `console/dist/index.html` has no inline `<script>` tags (`script-src 'self'` compatible).
- [ ] Desktop widths (`1120px`, `1280px`, `1440px`) maintain horizontal layout with the rail folded to a `40px` strip below `1200px` (floating open on hover; the settings rail stays full width, or `62px` icons when narrow), and light/dark modes plus empty/loading/409/403 states work cleanly.
