# ADR-0058: The audit log keeps wrong passwords, account locks and refused requests, and no client addresses

**Date**: 2026-12-23
**Status**: accepted
**Deciders**: Synapse Lab Console project owner (issue #137)

Builds on [ADR-0052](0052-open-entrance-limits.md) (entrance limits) and [ADR-0033](0033-console-current-password-lock.md) (the current-password lock). It answers the question ADR-0052 decision 2 left open: the audit log records no client address.

## Context

The audit log held successful actions and a few failures (current password, second factor, mail test, entrance limit, refresh token reuse). A wrong sign-in password was only counted on the account, so nobody could tell afterwards who had been guessed at and when, and a `403` left no trace. OWASP's logging guidance and ASVS count authentication failures, lockouts and denied access among the events to keep. `audit_logs` is never deleted ([ADR-0008](0008-retention-and-decision-history-deletion.md)), so whatever anybody can trigger must be bounded.

## Decision

1. **A wrong password for an existing account is recorded** as `FAILURE`: `admin.login` at the console, `auth.login` at the linked client's sign-in, `auth.password_check` where a password is confirmed against the same count (signup resubmission, activation request, password change, device registration). The target is the account. The actor is the account only where the caller already holds its session; otherwise there is none. Metadata is `attempts` and `locked` on the app side and nothing at the console. It commits in the same transaction as the count.
2. **An unknown login ID is not recorded.** People type passwords into the ID field, and the log cannot be cleaned. ADR-0052's limits and server warnings cover it.
3. **The moment an account locks is one more record, `auth.locked`,** named like `two_factor.locked`. A wrong password after a lock ran out locks again and is recorded again. The console's current-password lock keeps its `locked: true` on `admin.password_check`.
4. **Console failures are capped at five records per account and address in 15 minutes.** The console has no account lock (ADR-0052 decision 4), so without a cap one address could add 7,200 records a day. The app side needs none: the lock already stops it. The count is held in memory, like the entrance limits.
5. **A signed-in caller's `403` is recorded** as `access.denied`, `DENIED`, with the caller as actor, the route's shape (`/admin/api/users/:id`) as target and the method and error code as metadata. Never the path as sent, the query or the body. The same caller, route, method and code leave one record in ten minutes. A `403` to someone not signed in (an unapproved account's sign-in) is not one of these.
6. **No client address is recorded** (the owner's decision). `audit_logs.client_ip` stays empty for every request; the only value in it is the `cli` of the two host commands.
7. **The console filters by each result** (success, failure, denied, revoked) instead of "success / other", and the search matches what the list shows: actor and target by name as well as by ID, so a failed sign-in, which has no actor, is found by its account.

## Alternatives Considered

### Record the client address
- **Pros**: Tells where a guess came from; common in security logs.
- **Cons**: Personal data in a log that is never deleted.
- **Why not**: The project owner decided not to collect it. `docs/architecture.md` had listed it, but it was never filled.

### Record every console failure
- **Pros**: Exact counts.
- **Cons**: Anybody can grow a permanent log, about 7,200 records a day from one address.
- **Why not**: Five per account and address already shows that guessing happened.

### Record every `403`
- **Pros**: Exact counts.
- **Cons**: A signed-in caller can grow the log without end.
- **Why not**: Counting every request is the access log's work (issue #138).

## Consequences

### Positive
- Password guessing, lockouts and attempts beyond one's permission can be traced.

### Negative
- Without addresses, the log cannot tell where an attempt came from.
- A sixth console guess within 15 minutes from the same address is not in the log, and a restart starts the count again.
- A correct password refused for the account's state (revoked, pending, another device) is still not recorded.

### Risks
- A failed console sign-in writes to the database only for an existing account, so its answer takes slightly longer than for an unknown one. The difference is one small commit beside an Argon2id verification, the app side already wrote its count this way, and after five records nothing is written.
