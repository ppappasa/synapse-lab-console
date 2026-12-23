# ADR-0061: Everyone who signs in to the console can find and read shared content there, through read endpoints that follow the linked client's rules

**Date**: 2026-12-23
**Status**: accepted. Decision 1 (a separate `둘러보기` menu) is replaced by [ADR-0065](0065-one-skill-screen-to-read-and-manage.md).
**Deciders**: Synapse Lab Console project owner (issue #149)

Extends [ADR-0044](0044-open-account-pages-and-recovery.md) (anyone with an active account may sign in to the console).

## Context

A plain user who signs in to the console finds only the group screen, and can read a shared skill only in the linked client. The existing `/admin/api/skills` endpoints are for administration: they show pending and blocked versions and audit each view as an administrator's. Rules and design documents will be shared later as well, so the structure must hold more than one kind of content.

## Decision

1. **A `둘러보기` (Browse) menu under `콘텐츠` for every signed-in account**, with a store of cards and a reading page (text, files, versions). It is the first screen of an account with no approval work. The administration screen `스킬` stays a separate item for those who may use it.
2. **Later content types become shelves of the same store, one per type** (option B of the mock-ups). Until there is a second type there is one screen and no type menu.
3. **Approval screens become a queue beside a review pane** (option C): deciding one request opens the next. This is built as its own step.
4. **New read endpoints under `/admin/api/content/*`.** They use the console session and call the same functions as `/v1/synapse-lab/skills*` with the caller's own ID. Approval, sharing scope, blocks, the skill access switch and the `skill.file_view` audit entry are therefore the same as in the client. An admin role widens nothing here.
5. **Deputy approvers may call them** as the users they are. This is the one exception to "every other `/admin/api/*` endpoint refuses a deputy".
6. **Opening a text or a file is recorded, and the page says so.** The text is fetched once per opening; changing between the drawn and the raw view does not fetch it again.

## Alternatives Considered

### Alternative 1: Let the console call `/v1/synapse-lab/skills*`
- **Pros**: No new endpoints.
- **Cons**: Those take an app Bearer token, and the console has a cookie with CSRF protection.
- **Why not**: The two session kinds are kept apart on purpose.

### Alternative 2: Open `/admin/api/skills` to every user with a narrower answer
- **Pros**: One set of endpoints.
- **Cons**: One endpoint with two visibility rules; a mistake would show pending versions to everyone.
- **Why not**: The unapproved-version rule is an invariant and should not depend on a branch.

### Alternative 3: One mixed list of all content types
- **Pros**: One search over everything.
- **Cons**: A skill is installed, a rule is applied and a document is read; one card cannot show what matters for each.
- **Why not**: The owner chose shelves per type.

## Consequences

### Positive
- People can read a skill before installing it, without the client.
- One implementation of the visibility rules, tested from both sides.

### Negative
- The menu holds both `둘러보기` and `스킬` for administrators, who must learn the difference.

### Risks
- A new rule added to the client handlers outside the shared functions would not reach the console; the contract tests `TEST-CONTENT-001` and `TEST-CONTENT-002` compare the results.
