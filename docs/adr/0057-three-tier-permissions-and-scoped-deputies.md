# ADR-0057: Permissions have three tiers (system administrator, group administrator, user) with one deputy seat per scope

**Date**: 2026-12-22
**Status**: proposed
**Deciders**: Synapse Lab Console project owner (issue #49)

Amends [ADR-0009](0009-deputy-approvers.md) (deputies), [ADR-0045](0045-group-management-and-scoped-approvals.md) (group leader naming and powers) and [ADR-0053](0053-admin-mediated-recovery-request.md) (who decides recovery requests). The implementation is split into follow-up issues (see Consequences); this ADR records the model they follow.

## Context

Permissions grew one feature at a time. There are four function roles in `admin_roles` (`SYSTEM_ADMIN`, `USER_ADMIN`, `SKILL_ADMIN`, `AUDITOR`), deputy approvers in `approval_delegates` (ADR-0009), and the group leader in `groups.leader_id` (ADR-0045). The same power, deciding pending requests, sits in all three, each granted by a different path. Names do not match content (a "group administrator" is not an administrator role; the skill access switch belongs to `USER_ADMIN`, not `SKILL_ADMIN`). Every handler lists its own roles in `require_role(&[...])`, so no single place answers "what may this role do". Groups added a second axis, scope, on top of the function axis.

The product is under development and has never been installed, so no account holds a role that would be removed, and nothing has to be migrated for a customer. The user and skill administrator roles are server-wide, not per group, so they never expressed "manage only my group".

## Decision

### Tiers

1. **Three tiers.** `SYSTEM_ADMIN` (the whole server), **group administrator** (one group; the former "group leader", `leader_id`), and user. `USER_ADMIN`, `SKILL_ADMIN` and `AUDITOR` are removed. "Group leader" becomes "group administrator" in the console and documents; code identifiers (`leader_*`) keep their names.
2. **A system administrator holds every power.** Decisions on all users and skills, role and deputy appointment, groups and group administrators, policy settings, account actions, plaintext views, history deletion.
3. **How many.** One or more; the recommendation for operation is one or two. Fixing it at exactly one is **deferred until a product administrator and a recovery path exist** (decision 15). The last active system administrator stays protected as now.
4. **Audit reading belongs to the system administrator.** Removing the auditor means administrators read the log of their own actions. `audit_logs` stays written in the same transaction as the action and is never deleted; shipping it outside the server is recommended in the operating notes and is not built here.
5. **The first system administrator is made on the host** by `bootstrap-admin` (existing behaviour); no app role is involved.

### Deputies

6. **One seat per scope.** One **system deputy** for the whole server (any system administrator appoints, replaces or releases it; today's separate user and skill deputies merge into it), and one **group deputy** per group, appointed by that group's administrator or a system administrator and limited to that group and its members.
7. **A deputy adds a person; it does not move power.** The appointing administrator keeps every power and may act at any time. A request decided twice is settled by the existing `version` check: the first decision wins, the second gets `409`. The end date stays optional (ADR-0009).
8. **Release.** A group deputy is released when the group administrator is replaced (the grant followed the appointer), when the deputy leaves the group or the account is deactivated, discarded or revoked, when the group is deleted, and when the deputy becomes the group administrator. The system deputy is released when its account is deactivated, discarded or revoked. Every release is audited.
9. **A deputy holds all the powers of its principal.** The system deputy has every power of a system administrator, and the group deputy every power of the group administrator of its group, including the decisions listed in decisions 2 and 13. The model is kept coarse on purpose: splitting powers function by function is hard to get right before the product is used. If testing and use show a concrete problem, a power is taken away from deputies one at a time, each time recorded in an ADR that amends this one.
10. **The one limit from the start: a deputy cannot appoint a deputy of its own.** Only the principal (a system administrator, or the group administrator of that group; a system administrator for any group) appoints, replaces or releases a deputy. This keeps the chain of delegation one level deep and the seat count at one per scope.
11. **Appointing and acting are visible.** Appointing and releasing a system deputy is shown to every system administrator and needs recent re-authentication and a reason; decisions made by a deputy are marked as such in the history. A deputy may approve a skill version it published itself, as administrators may (ADR-0007); the history shows publisher and approver.
12. **The rules that bind everyone bind a deputy too.** No self-approval, revocation, deletion or role change of one's own **user account**; the last active system administrator is protected; an action needing recent re-authentication needs it from the deputy as well.

### Group administrator

13. **Powers.** Decide signup and skill requests of its group (ADR-0045), decide deletion requests of a skill that is deployed to its group only (a skill deployed to all, or to several groups, or to a group without administrator, stays with system administrators), manage members and the group's intake and rules as the group features gain them, and act on the accounts of its members as follows. **Unlock and end sessions** are allowed. **Password reset** is allowed only to answer a recovery request the member filed (ADR-0053), never at will, and never for a member who belongs to another group too or holds a protected account (system administrator, group administrator, deputy). The reset needs a reason and recent re-authentication, notifies the account holder and is audited with the group. Without this limit a group administrator, who can add any active user to its group without consent, could take over any account. The **skill access switch** (ADR-0011) stays with system administrators because it cuts a user's access to every group's skills, not only this one.
14. **Replacing the group administrator** is a hand-over (audited as `group.leader_update`) and releases the group deputy (decision 8).

### Later and open

15. **Product administrator.** An operator who upgrades and maintains the product, possibly with database access, is **not part of this decision** and is discussed later. The preferred direction is an operations plane outside the app (host work, break-glass database access that the customer permits, records outside the app) and not an app role that duplicates the system administrator. Nothing here blocks it.
16. **Open items.** There is no open item that blocks `accepted`. Problems expected to show first, to be watched while testing: a deputy replacing or revoking the administrator it stands in for, a deputy granting the system administrator role to another account, and a deputy resetting the password of an administrator account (decision 9 allows all three today).

## Alternatives Considered

### Alternative 1: Keep the four function roles
- **Pros**: no change to code, contract or documents.
- **Cons**: the complexity that prompted this ADR stays; user and skill administrators are server-wide and never covered "my group".
- **Why not**: the project has no installed server, so the cost of removal is lowest now.

### Alternative 2: A general model of role × scope × expiry in one grant table
- **Pros**: one place for every grant, the usual long-term shape.
- **Cons**: a migration and a rewrite of every permission check, far larger than this issue and the groups' needs.
- **Why not**: three tiers cover what is needed. A single `can(account, permission, scope)` check can be introduced step by step later without this table.

### Alternative 3: Limit a deputy to listed daily work, function by function
- **Pros**: a deputy cannot raise itself or change policy; less risk while the deputy is away.
- **Cons**: every function has to be classified (members, switches, deletion requests, recovery) before the product has been used; the classification produced inconsistencies in review (a deputy could approve a signup that adds a member but not add the member directly).
- **Why not**: too detailed to get right in advance. Powers are limited later, one at a time, when a problem is seen (decision 9). The one limit set now is decision 10.

### Alternative 4: Exactly one system administrator
- **Pros**: simplest statement of who is in charge.
- **Cons**: no recovery when that account is locked, lost or compromised (administrator accounts are outside password recovery); replacing it needs a hand-over procedure and a host recovery command that do not exist.
- **Why not**: deferred to the product administrator discussion (decision 3).

### Alternative 5: A product administrator as an app role with system administrator powers
- **Pros**: visible in the console.
- **Cons**: overlaps the system administrator, tangles the last-administrator rule, and direct database access bypasses the audit invariant whatever the app role says.
- **Why not**: deferred (decision 15).

## Consequences

### Positive
- Three tiers match the three scopes of the data: server, group, self.
- One deputy seat per scope is easy to explain and to show; absence is covered by a chain: group deputy, group administrator, system administrator.
- The permission table of this ADR becomes the one reference for menus, documents and checks.

### Negative
- Daily account actions concentrate on system administrators until group administrators gain theirs.
- A deputy is close to a second administrator: the differences are one seat per scope, an optional end date, no count in the last-administrator protection, the "on behalf of" mark in the history, and no appointing of its own deputy.
- A single deputy seat per scope can itself be absent; operation notes recommend two system administrators.
- Removing roles touches the OpenAPI enum, the console types, `CHECK (role IN (...))` in `0001_init.sql`, contract tests, 13 ADRs, `CLAUDE.md`, `TESTS.md` and skills. Applied migrations are not edited (ADR-0046); a new migration rebuilds `admin_roles` or the code stops using the removed values.

### Risks
- **Deputy reach.** A system deputy can approve any group's signups and skills, read skill plaintext, grant the system administrator role to another account, and replace or revoke the administrator it stands in for; a group deputy can replace its group's administrator. Accepted for now (decision 9); mitigated by the appointment record (decisions 10 and 11), the history mark, the rules that bind everyone (decision 12), and the one-level chain. Watch these first when testing and limit them one at a time if they cause harm.
- **Log tampering** without an auditor: mitigated by atomic, never-deleted `audit_logs`; shipping outside the server is advised.
- **Password reset by a group administrator** could become a takeover path: bounded by decision 13 (recovery request only, single-group members only, protected accounts excluded, notification and audit).

## Follow-up work (separate issues)

1. Remove the three roles (migration, contract, console, tests, documents).
2. One system deputy seat and the group deputy, with release rules.
3. Group administrator's account actions on members.
4. Intake settings: group-level intake. (The signup switch was renamed `신규 사용자 접수` and the `신규 스킬 접수` switch added by PR #128.)
5. Filter rules readable by users, group rules.
6. `bootstrap-admin` forced password change at first sign-in and an administrator recovery command (with the product administrator discussion).

Issue #49 covered only the structure of the settings menu categories and the visibility conditions it needs, and did not wait for the role removal; that part is done (PR #128: four subtitled groups, the renamed `신규 사용자 접수` switch and the new `신규 스킬 접수` switch). When the roles are removed, only the visibility conditions of the menu change.
