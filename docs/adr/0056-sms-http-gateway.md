# ADR-0056: Text messages go through one HTTP gateway described by the system administrator, to proven numbers only

**Date**: 2026-12-21
**Status**: accepted
**Deciders**: Synapse Lab Console project owner (issue #93)

Builds the SMS half that [ADR-0051](0051-mail-smtp-connection.md) decision 8 left to its own ADR, on the queue of [ADR-0054](0054-mail-queue-and-email-verification.md) and the method choice of [ADR-0055](0055-recovery-by-mail.md).

## Context

A customer's installation brings its own SMS API, and unlike mail there is no standard: address, authentication, body and the meaning of an answer differ. No customer's API description exists yet; one comes when the product is installed for a real customer, so this design cannot be fitted to it in advance. The API is usually inside the company network. A text message costs money, so a repeated send is not harmless as a repeated mail is. Phone numbers are stored as typed (7 to 15 digits, with or without `+`) and nothing proves them, while [ADR-0044](0044-open-account-pages-and-recovery.md) decision 7 allows a code only to a verified contact.

## Decision

### The connection

1. **One connection, guarded and tested like mail.** `설정 > 연동` holds it: `GET`, `PUT`, `DELETE /admin/api/settings/sms` and `POST .../sms/test`. ADR-0051 decisions 3, 4 and 6 apply unchanged: `SYSTEM_ADMIN` only, recent re-authentication, reason, `version`, audit of field names only (`settings.sms_create`, `_update`, `_delete`, `_test`), a save clears `tested_at` (except one that changes only the daily limit of decision 10), one test per 10 seconds, and `available` means saved and tested. A test is a real, billed message to a number typed for that test and never stored.
2. **A described `POST` request.** The administrator enters:
   - the address (`https` or `http`);
   - headers (name and value);
   - the body, either `JSON` or a form (name and value pairs);
   - placeholders `{to}`, `{text}`, `{messageId}` (the queue row, for a gateway that drops repeats) and `{secret.NAME}`.

   A placeholder is filled **after** the template is parsed: into a JSON string value, a form value or a header value, and escaped for that place, so a value cannot change the shape of the request. The address takes no placeholder and no user info, so numbers, codes and secrets never stand in a URL. An unknown placeholder or a body without `{to}` and `{text}` is `400 validation_error`.
3. **Secrets are named and write-only.** Keys, tokens and passwords are entered as named secrets, sealed like the SMTP password (`adehone:v1:sms-settings:secret:NAME`), never returned, logged or audited. Headers and body hold only the placeholder, so they can be shown and edited. **Changing the scheme, host or port requires every secret to be typed again**, so a saved secret cannot be redirected to another server. As with mail, `http` refuses secrets, and a private CA may be added but certificate checking cannot be turned off.
4. **Where the server may connect.** Private and loopback addresses are **allowed**: that is where an in-house gateway lives. Link-local addresses (which include cloud metadata services), unspecified and multicast addresses are refused, checked on the address actually connected to. Redirects are not followed, the proxy variables of the environment are ignored, connecting and the whole exchange have a 10 second limit, and at most 64 KiB of the answer is read. The answer is never shown, stored or logged.
5. **What counts as sent.** By default any `2xx`. An optional body rule (a JSON pointer and the accepted values, for example `/result/code` is `0000`) also has to match, for gateways that answer `200` to a failure. Failures are the fixed codes `connect_failed`, `timeout`, `tls_failed`, `auth_failed` (`401`, `403`), `rejected` (other `4xx`, or the body rule fails) and `send_failed`.

### Numbers and text

6. **The number is converted at send time.** The settings hold a home country code (default `82`) and the format the gateway wants: national (`01012345678`), international (`+821012345678`) or international without `+`. Spaces, hyphens and parentheses are removed. A number that starts with one `0` is a home number; one that starts with `+` is international; `00` is not read as either. A number that cannot be written in the chosen format (a foreign number with `national`, or neither `0` nor `+`) fails as `unsupported_number`. The stored value does not change.
7. **Short fixed texts.** The server writes them, in Korean, each within 90 bytes so that it stays one SMS; only an unusually long login ID can exceed it. The sender number, message type and similar gateway fields are literals the administrator puts in the body.

### Sending and proof

8. **The same queue, a channel apart.** A migration adds `channel` to `mail_outbox` (no `CHECK`; the table keeps its name). Mail and SMS each have their own task, so a slow gateway does not hold up mail, and the limits of each channel count only its own rows.
9. **Never send twice on a guess.** A message is retried (waits of ADR-0054 decision 4) only when it certainly did not go out: `connect_failed`, `tls_failed`, or an answer of `429` or `503`. A timeout after the request was written, and every other failure, ends the message; the person asks again. So does a row that a stopped process left as being sent: it may have reached the gateway, so it is finished as `interrupted` instead of taken again as a mail is.
10. **Limits in the last 24 hours**: 5 per account and 5 per number, constants in one place, and an overall limit that **starts at 200 and is changed in the SMS settings** (1 to 10,000), with the same guards as the connection; the audit holds the field name only. A change of the limit alone keeps `tested_at`, and a limit below what was already sent stops new messages until the window passes. The number is counted by a keyed hash of its international form, so two spellings are one number. Test sends are not counted. The settings screen shows the messages of the last 24 hours beside the limit.
11. **A phone number is proven on `설정 > 계정`**, as an email address is: a six-digit code (10 minutes, five tries, single use, one per account, a minute apart) in `verification_codes` with its own purpose, and `users.phone_verified_mac` over the account and the international form. Any change of the number drops the mark. A number entered by an administrator stays unproven until its holder proves it.
12. **`sms` becomes a method that can be chosen** while the connection is `available` (ADR-0055 decision 1), and `recoveryChannels` may then hold `sms`. Recovery works as ADR-0055 decisions 2 to 6 and 8 describe for mail, with a proven number in place of a proven address, on `/recovery/password/sms`, `/recovery/password/sms/confirm` and `/recovery/login-id/sms`. Leaving `sms` deletes waiting recovery codes and unsent recovery texts, and keeps proven numbers. The three entrances count apart from the mail ones with the same numbers, a number the gateway's format cannot write ends silently, and a code that is proving a number is not a recovery code, so it stays.

### Order of work

Three changes: ① connection, screen and test send (built 2026-12-21, migration 0038), ② queue channel, the limits with the overall limit in the settings, and number proof (built 2026-12-21, migration 0039), ③ recovery by text (built 2026-12-21, no migration). The limit is not a setting before ②, where something first counts against it.

## Alternatives Considered

### Alternative 1: One adapter per vendor
- **Pros**: Simple screen; signatures and vendor answers handled exactly.
- **Cons**: Each customer's own API needs a release.
- **Why not**: Installations bring in-house gateways that cannot be known in advance.

### Alternative 2: The server defines the API and the customer builds a relay to it
- **Pros**: Least code and no templating; one behavior to test.
- **Cons**: Every installation must build and run a program before it can send.
- **Why not**: The premise is that the server connects to the API the customer already has. A relay remains the way out for an API this form cannot express.

### Alternative 3: Block private address ranges
- **Pros**: The usual defense against server-side request forgery.
- **Cons**: Blocks the in-house gateway, the main case.
- **Why not**: The address is set only by a `SYSTEM_ADMIN` with a recent password check and the answer is never shown (ADR-0051 decision 9).

### Alternative 4: A scripting step to build the request
- **Pros**: Covers signatures and token exchange.
- **Cons**: Runs administrator code inside a server that holds the master key.
- **Why not**: The risk is out of proportion to the need.

### Alternative 5: Text unproven numbers
- **Pros**: Recovery by text works at once.
- **Cons**: A mistyped number receives someone's password code.
- **Why not**: Already excluded by ADR-0044 decision 7.

## Consequences

### Positive
- Most HTTP SMS APIs can be connected without a release, and an installation without SMS behaves as today.
- A saved secret is never shown and cannot be moved to another host.
- Recovery reuses the queue, the code table and the open-page rules.

### Negative
- **Not supported**: per-request signatures (HMAC), OAuth token exchange, client certificates (mTLS), `GET` with query parameters, SMPP, and agents that poll a database table. Such an installation needs a relay.
- The form is harder to fill in than the mail form.
- A message lost after a timeout is not retried.
- Right after choosing `sms`, only accounts that have proven a number can recover alone.
- An HTTP client with TLS is added, pinned to versions that build on Rust 1.80.

### Risks
- **Cost abuse**: strangers who know a login ID and name can cause up to 5 texts a day to its holder, and many such targets can use up the overall limit (200 unless changed), which stops texts for everyone until the window passes or the limit is raised. The administrator request still works.
- A gateway that accepts and does not deliver shows as sent; the page offers the administrator.
- A wrong body rule can make delivered messages look failed. The test send shows it before the connection is used.
- Changed or reassigned numbers stay proven until the account changes them; a new owner of the number also needs the login ID and name to get a code.

## To check when a customer's API is known

The owner decided to go ahead without a description (2026-12-21). When the first one arrives, compare it with decisions 2 to 7 before installing. A way listed under "Not supported" means either a relay or a later ADR that amends this one.

`http` with a secret stays refused (decision 3), so an in-house gateway that offers only `http` and needs an API key cannot be connected as it is.
