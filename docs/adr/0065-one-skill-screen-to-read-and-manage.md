# ADR-0065: One `스킬` screen holds reading and managing, and the screen over all content types waits for a second type

**Date**: 2026-12-23
**Status**: accepted. Replaces decision 1 of [ADR-0061](0061-content-store-in-the-console.md) (a `둘러보기` menu beside a separate `스킬` menu); its other decisions stay.
**Deciders**: Synapse Lab Console project owner (issue #149)

## Context

Administrators had two menus for the same skills: `둘러보기` to read and `스킬` to manage. The approved structure (option B, [DESIGN.md](../../DESIGN.md) §4.1 and §5.1) gives each content type its own screen with a `읽기`·`관리` switch, and rules and design documents will be added later. What the menu should hold while skills are the only type was open. Mock-ups: [issue-149-skill-menu-options.html](../design/reference/issue-149-skill-menu-options.html).

## Decision

1. **`콘텐츠` holds one item, `스킬`, for every signed-in account.** It opens on the read side: the cards and the reading page of ADR-0061.
2. **Those who may manage skills get a `읽기`·`관리` switch** (`SYSTEM_ADMIN`, `SKILL_ADMIN`, group leaders), in a bar at the top so that it stays in place when pressed. Nobody else sees it. What each may do on the manage side does not change.
3. **`전체 콘텐츠` is added with the second content type.** It lists every type the account may read and is read-only. `규칙` and `설계 문서` then get items like `스킬`, and `스킬` does not move.
4. **The two sides lead to each other.** `본문 읽기` in a skill's detail opens the reading page, whose way back is that detail. Pressing `관리` while reading opens the detail of that skill, or only the list when the account does not manage it. Links from other screens to a skill's detail open the manage side.
5. **The read side keeps its own rules.** A managed skill the account may not read shows the existing "not available" page; no permission is widened. Switching sides opens no text, so it leaves no viewing record.

## Alternatives Considered

### Alternative 1: Only `둘러보기`, with the switch inside it
- **Pros**: Fewest menus; matches the earlier DESIGN.md §4.1.
- **Cons**: Managing skills would move to `스킬` once rules arrive.
- **Why not**: More types are planned, so administrators would have to learn the place twice.

### Alternative 2: `둘러보기` and `스킬` now
- **Pros**: The final menu from the start.
- **Cons**: Until a second type exists both show the same list.
- **Why not**: Two items for one list.

### Alternative 3: Keep both menus and add buttons between them
- **Pros**: The smallest change.
- **Cons**: The same skills stay split over two menus.
- **Why not**: It does not lead to the approved structure.

## Consequences

### Positive
- Later types only add items; nothing moves.
- A detail and its text are one press apart.

### Negative
- An administrator who mostly manages presses `관리` on each visit from the menu.

### Risks
- `읽기` is also a choice inside the reading page (`읽기`·`원문`). The two groups have different accessible names (`스킬 화면 전환`, `본문 표시 방식`).
