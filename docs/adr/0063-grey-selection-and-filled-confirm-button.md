# ADR-0063: Selection is one grey face with no orange bar, muted text is darker, and confirming buttons are filled

**Date**: 2026-12-23
**Status**: accepted. Supersedes the selected-row bar, the muted text colour and the "every other action is an outline button" rule of [ADR-0037](0037-neutral-light-theme-and-button-tiers.md). [ADR-0038](0038-pills-for-kind-and-state.md) is unchanged. Muted text colour superseded by [ADR-0064](0064-shadcn-ui-components.md).
**Deciders**: Synapse Lab Console project owner (issue #149)

## Context

The owner compared three new palettes with the present colours and kept the present ones, asking for improvements within them. Measured on the mock-ups, muted text reached only 4.1:1 to 4.3:1 on grey faces, selection looked different in the menu and in lists, and the button that carries out an approval looked like any other.

## Decision

1. **What is selected has the rail's grey face everywhere** (`--nav-selected`: `#E7E7E7`, dark `#37373D`). The orange bar and its token `--row-bar` are removed from every list.
2. **Muted text is `#636363`** (dark `#A8A8A8`), at least 4.5:1 on the sheet, the rail and the selected face. On a selected row, status colours that would fall below 4.5:1 take a slightly stronger value.
3. **A new class `btn-confirm`** fills the button that carries out an approval, an approval of the chosen rows, or the confirmation in a dialog: ink black in the light theme, light grey in the dark theme. `btn-primary` stays for sign-in and sign-out, and destructive confirmations stay red.
4. **Pills that name a request's kind keep their colours**, on the owner's decision. Icons of content types are neutral.

## Alternatives Considered

### Alternative 1: A new palette (cobalt, teal or plum)
- **Pros**: A more distinct look.
- **Why not**: The owner preferred the present colours.

### Alternative 2: Use `btn-primary` for approvals
- **Pros**: No new class.
- **Cons**: It is orange in the dark theme, beside the orange "needs a look" pills.
- **Why not**: A neutral fill reads the same in both themes.

## Consequences

### Positive
- One rule for selection, and readable small text on every face.

### Negative
- Selection now rests on a single grey step (about 1.2:1 against the sheet); the open detail pane beside it names the row as well.

### Risks
- A later colour change could undo the contrast; `TEST-UI-043` measures the pairs.
