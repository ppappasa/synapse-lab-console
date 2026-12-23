# ADR-0064: Build the console from shadcn/ui's components on its neutral theme

**Date**: 2026-12-23
**Status**: accepted. Supersedes decision 3 of [DESIGN.md](../../DESIGN.md) §6 (no library), the colours of [ADR-0037](0037-neutral-light-theme-and-button-tiers.md) in both themes, the colour meanings of [ADR-0038](0038-pills-for-kind-and-state.md), and the muted text colour of [ADR-0063](0063-grey-selection-and-filled-confirm-button.md). The grey selection and the filled confirming button of ADR-0063 stay.
**Deciders**: Synapse Lab Console project owner

## Context

The approved mock-ups already look much like ui.shadcn.com, and the owner wants the console to look like it. The library had been left out because a library that writes `<style>` elements at run time breaks the console's CSP (`default-src 'self'`). Measured against that policy in Chrome, the Base UI edition of shadcn/ui writes one such element, for hiding scrollbars, and none once `CSPProvider disableStyleElements` wraps the page. Menus, popovers and dialogs are placed through the CSSOM, which the policy allows.

## Decision

1. **Parts**: `console/src/components/ui/` holds shadcn/ui's source (style `base-nova`, on `@base-ui/react`), added with its command line tool and left unedited. Screens compose them; what the console adds (a queue, a review, a busy button) lives in `components/`.
2. **Colour**: both themes take shadcn/ui's neutral values unchanged. The VS Code greys and the orange of the dark theme are gone. The older token names (`--surface-*`, `--text-*` and others) pointed at the new ones while screens were being moved; every screen was moved on 2026-12-23 and those names and the `.btn-*` classes are deleted. File text and code are drawn with `CodeBlock` on the theme's own face and coloured by `shiki`, the highlighter that comes with it. Those colours tell syntax apart and are the one exception to decision 3. Only listed languages and texts of a bounded size are coloured, because the work runs while the page draws and the text is untrusted.
3. **Meaning**: only red carries a meaning of its own. A request's kind and details are `Badge`s: `secondary` for something new or positive, `outline` for a change or plain information, `destructive` for a removal, a refusal or a secret-scan warning. The words and icons say the rest.
4. **Size**: controls are 32px. Text is one step below shadcn/ui's: 13px for the body and 15px for a document being read, set by overriding Tailwind's `--text-*` in `tokens.css` so the parts stay unedited. It was 14px and 16px at first; the owner found every screen too large (2026-12-23). The audit log and the decision history keep 34px rows.
5. **Kept**: `CSPProvider` in both entry points and no change to the server's CSP; no Geist font, which has no Hangul; the rail that folds and floats (ADR-0031). Since 2026-12-23 its content is shadcn/ui's `Sidebar` with `collapsible="none"` (`components/RailSidebar.tsx`), so the part neither folds by itself nor turns into a mobile menu, and its `Ctrl+B` drives the rail's own fold; the dark `--sidebar-primary` is the neutral one instead of shadcn/ui's blue; failure notices closed by hand (ADR-0010).
6. **Order**: the two approval screens first, for the owner to confirm, then the shared parts, the other screens and the signup pages.

## Alternatives Considered

### Alternative 1: Keep the hand-built parts and only restyle them
- **Pros**: No new dependency.
- **Cons**: Focus handling, placement and keyboard behaviour stay the project's to write and test.
- **Why not**: The owner asked for the library's components, and the reason to avoid it does not hold for Base UI.

### Alternative 2: Keep green and orange for approved and warning states
- **Pros**: States are told apart at a glance.
- **Cons**: A second colour system beside the theme.
- **Why not**: Recommended to the owner, who chose to follow shadcn/ui.

## Consequences

### Positive
- Dialogs hold the focus and hide the page behind them, and menus are never cut by a scrolling pane.
- New screens start from documented parts.

### Negative
- Fewer rows fit on a screen.
- Muted text on a grey face is 4.35:1 in the light theme, under the 4.5:1 of WCAG AA. The owner chose shadcn/ui's value knowing this.
- About 80 kB more JavaScript (gzip) for the console.

### Risks
- An update of a part could write `<style>` again. `tools/console-check/check.mjs` fails on any CSP violation in the real server.
