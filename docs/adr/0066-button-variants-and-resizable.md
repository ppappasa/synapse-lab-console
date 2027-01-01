# ADR-0066: A button's variant says what it does, and resizing uses shadcn/ui's Resizable

**Date**: 2027-01-01
**Status**: accepted. Supersedes the button rule of [ADR-0063](0063-grey-selection-and-filled-confirm-button.md) (only confirming buttons filled) and, for buttons, decision 3 of [ADR-0064](0064-shadcn-ui-components.md) (red for a refusal).
**Deciders**: Synapse Lab Console project owner (issue #155)

## Context

The console drew saving and creating as `outline`, refusing and switching off as `destructive`, and resized its rail and detail pane with its own handle and hook. The owner asked for one rule per variant and for shadcn/ui's Resizable wherever a width can be changed.

## Decision

1. **`default`**: the button that carries out what the screen, dialog or form is for (sign in, approve, confirm, save, create, add).
2. **`destructive`**: deletion only, trash icons included, and the confirm button of a dialog that deletes. Rejecting, disabling an account or a skill, blocking a version and excluding a group are `outline`.
3. **`secondary`**: choosing a value inside an entry form (a `FilterMenu` with `inForm`, the administrator role buttons). Toolbar filters stay `outline`.
4. **`outline`**: every other button with words. Icon-only buttons (close, paging, the rail's controls, copy) and items of a menu or a tree stay `ghost`.
5. **Resizing**: the rail and the list/detail split are `ResizablePanelGroup`, `ResizablePanel` and `ResizableHandle` without its grip (`react-resizable-panels` 4). The console keeps what the library does not: a width in pixels per browser (`useRememberedWidth`), and double-click back to the default.

## Alternatives Considered

### Alternative 1: Keep refusals red
- **Pros**: A refusal stands out beside an approval.
- **Cons**: Red then means two things.
- **Why not**: Recommended to the owner, who chose red for deletion alone.

### Alternative 2: Keep the hand-built handle and only restyle it
- **Pros**: No new dependency, and the keyboard keeps its 16px steps.
- **Cons**: Not the component the owner asked for.
- **Why not**: Issue #155 names Resizable.

## Consequences

### Positive
- The variant can be read off what a button does.
- The line between panes is the library's own, and the drag cursor shows that a width can be changed.

### Negative
- The handle moves by the library's rules: arrows step a twentieth of the group (not 16px, and `Shift` does nothing), and `Home` and `End` go to the bounds instead of resetting.
- One more runtime dependency.

### Risks
- The library sets the drag cursor through a constructed stylesheet, which the CSP allows. An update that writes a `<style>` element would be blocked; `tools/console-check/check.mjs` fails on a CSP violation.
