# ADR-0060: The log names the cause of an internal error, from a reviewed list of error types

**Date**: 2026-12-23
**Status**: accepted
**Deciders**: Synapse Lab Console project owner (issue #144)

Builds on [ADR-0059](0059-request-log-for-failed-requests.md) (a request ID on every log line).

## Context

About 970 places turned an error into a `500` with `map_err(|_| ApiError::internal("…"))`. The log kept the fixed phrase and lost the error, so a locked database, a full disk and damaged data looked the same. Logging every error's own text is not safe either: a JSON error quotes the value it read, a base64 error a byte of it, an archive error a file's name, and those can be contact details, keys or skill content.

## Decision

1. **`ApiError::internal_from("…")` takes the error and logs its cause** next to the phrase. The answer is unchanged: `internal_error` with a fixed message.
2. **Only reviewed error types can be passed.** `internal_from` needs the `LogCause` trait (`error_cause.rs`), which says what may be logged for each type. An error type without it does not compile.
3. **What is logged:**

   | Error | Logged |
   |---|---|
   | Database | SQLite's code and message (they name tables, columns and constraints, not values); for an unreadable column only its name; otherwise the kind |
   | File | The operating system's error, without the path |
   | Storage | As above, or the hash of the missing ciphertext file |
   | JSON | Kind, line and column |
   | Encryption, archive, filter pattern, key store | The kind; an unknown master key's ID |
   | Text, base64, number, worker task | A fixed phrase |

4. **`/readyz` logs the cause the same way** when a check fails.
5. **A test refuses a new `map_err(|_| ApiError::internal(…))`.** Plain `ApiError::internal` stays for faults that have no error underneath, such as an unknown stored status.

## Alternatives Considered

### Alternative 1: Log every error with its `Display` text
- **Pros**: One line of code; the most detail.
- **Cons**: Puts stored values and key bytes into the log, and any new library error with them.
- **Why not**: The log must hold no secrets or contact details.

### Alternative 2: Log only the type of the error
- **Pros**: Nothing to review.
- **Cons**: "Database error" does not tell a lock from a missing table.
- **Why not**: It would not answer the question the issue asks.

## Consequences

### Positive
- A failure's cause can be read from the log without reproducing it.
- What may reach the log is decided in one file and enforced by the compiler.

### Negative
- JSON and archive errors say what kind of damage was found, not which field or file.

### Risks
- SQLite's messages are trusted to hold no values. That is so for the statements used here, which bind every value; a `RAISE` message in a future trigger must not include one.
- Mail and text message failures are not internal errors and keep their own fixed codes.
