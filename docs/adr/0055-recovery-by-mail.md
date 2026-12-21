# ADR-0055: An installation proves who someone is with one method, and a forgotten password or login ID can be recovered by mail

**Date**: 2026-12-21
**Status**: accepted
**Deciders**: Synapse Lab Console project owner (issue #83, follow-up of [ADR-0044](0044-open-account-pages-and-recovery.md) decision 7 and [ADR-0054](0054-mail-queue-and-email-verification.md))

Amends [ADR-0049](0049-app-number-matching-second-factor.md) decision 11: an on/off switch per method becomes a choice of one method, and there is no "off".

Builds the code step that [ADR-0044](0044-open-account-pages-and-recovery.md) decision 7 promised for when the connection of issue #93 exists, on the queue and the verified mark of [ADR-0054](0054-mail-queue-and-email-verification.md). The installation's mail server is the customer's own (ADR-0051); nothing here assumes more of it than the connection already does. SMS is not part of this change.

## Context

The open pages already offer the linked client's number match ([ADR-0049](0049-app-number-matching-second-factor.md)) and a request to an administrator ([ADR-0053](0053-admin-mediated-recovery-request.md)). A person without a signed-in PC has only the administrator, who is the slow path. The mail connection, its queue and a proven-address mark now exist, so the page can offer a code sent to the person's own mailbox. The page is open to anybody, so it must not tell a stranger whether a login ID, an address, a proof or a send limit exists.

## Decision

1. **One verification method per installation.** `설정 > 인증` offers `app` (the number match of ADR-0049), `email` and `sms`, and the system administrator chooses one. It is not tied to a purpose: recovery uses it today, and any later action that has to know who is asking (own-details change, #82) uses the same one.
   - `app` is the default. A method can be chosen only while it can work: `email` with a mail connection that is saved and passed its last test (ADR-0051 decision 3), `sms` not until it is built (`409 verification_method_unavailable`). While the chosen method cannot work, `app` applies and the screen says so; a mail server that is down for a moment does not change this, only the saved connection and its test do.
   - **There is no "off".** It would read as "change without proof", which no feature may mean: the setting chooses *how* someone is proven, never *whether*. A person the method cannot serve (no proven address, no registered device) is not let through; the page keeps offering the request to an administrator. A setting stored with the earlier switch of `app` reads as `app`.
   - **No fallback per person.** With `email` chosen, an account without a proven address has the administrator only. The open page cannot say who has one, so falling back to `app` would mean showing both ways to everybody, which is no choice.
   - **Changing it** needs `SYSTEM_ADMIN`, a recent re-authentication, a reason and the current `version`, and is audited as `settings.two_factor_update` with the method before and after. Leaving `app` ends the waiting number matches; leaving `email` deletes the mailed codes and drops the recovery mail not yet sent (`method_changed`). Proven addresses and registered devices stay.
   - **Device registration is apart.** It is a requirement of sign-in (ADR-0050) and keeps working whatever the method.
   - `recoveryChannels` of `signup-settings` holds exactly the method that applies.
2. **The first step answers the same `202`, with the same numbers, for every input that passed the limit and the shape checks, and does its work after the answer.** `POST /v1/synapse-lab/recovery/password/email` (login ID, name) answers `{codeValidMinutes: 10, resendAfterSeconds: 60}` and `POST .../login-id/email` (name, optional department) answers `{resendAfterSeconds: 60}`. The numbers are constants, so the answer promises what the page may say and never that a message exists. The lookup, the checks and the queueing run in a task started after the answer (the way of ADR-0053 decision 2), so the time of the answer does not depend on a match. Anything that does not qualify ends silently and writes nothing, and the page keeps offering the request to an administrator at every step.
3. **Password: a six-digit code, then a new password chosen by the person.** The code is valid 10 minutes, takes five wrong tries (the fifth deletes it), works once, exists once per account (asking again replaces it, not before a minute has passed; a request inside that minute mails nothing more) and is kept only as a keyed hash tied to the account and to the address it was mailed to. It lives in `verification_codes`, one row per account and purpose, not in `email_verifications`, and its hash has its own label and covers the purpose, so a code that proves an address can never reset a password and the reverse. `POST .../password/email/confirm` takes `{loginId, code, newPassword}`. The new password follows the signup password policy and must differ from the current one; a refusal for either reason does not spend the code. A success sets the password (no forced second change, since the person chose it), clears the lock counters, ends **every** session of the account, app and console, deletes the code and audits `user.password_recovery` with the method `email` and no value. A wrong, expired, used-up or never issued code and a login ID with no code all answer the same `400 recovery_code_invalid`, without a count of the tries left.
4. **Login ID: it is mailed, never shown.** `POST .../login-id/email` finds the one active account without an administrator role whose name (and department, when given) matches, and mails the ID to its proven address; two matches send nothing, as in ADR-0053. There is no code step: the mailbox is the proof. The page says only that it was sent if anything matched. This keeps ADR-0044's rule that the page never shows an ID, and it needs no searchable index of addresses, because the person is found by name as on the other two ways (the index ADR-0044 foresaw is not needed and is not built).
5. **Who qualifies** (every one of these ends silently when false): the account is `ACTIVE` and holds no administrator role; its address on file is the one its holder proved (`contact::email_is_verified`, ADR-0054 decision 6); `email` is the method that applies; no code or ID mail left for it in the last minute; and the daily send limits of ADR-0054 decision 5 are not reached. **A send limit is not an answer on this page**: the `429` the signed-in proof gives would show that an address was mailed, so here it is swallowed.
6. **Limits at the door** (ADR-0052): three new entrances count every call whether or not anything matched, with the numbers of the other recovery entrances for asking (address 5 an hour, login ID or name 3 a day, overall 200 a day) and wider ones for typing a code (address 20 an hour, login ID 15 a day, overall 1000 a day), because a typo or a refused password is a try too. The code's own five tries are the narrow limit under them.
7. **The queue takes the new messages without another rebuild.** Migration 0037 rebuilds `mail_outbox` once more, this time without the `CHECK` on `kind`; kinds are named in code and an unknown one is finished as `unknown_kind`. The sealed value is renamed `value` (rows sealed before it still open: `code` is its alias), since it now holds a code or a login ID. The two new kinds are `RECOVERY_PASSWORD_CODE` and `RECOVERY_LOGIN_ID`. The codes themselves are in `verification_codes` (account, purpose, method, keyed hash, keyed hash of the destination), shared by every later use of a mailed or texted code. Changing or deleting the address, or deleting the account, also deletes the waiting code (`discard_for_user_tx`).
8. **Audit**: `user.recovery_mail_queued` (no actor, the account as target, `{kind: PASSWORD_CODE | LOGIN_ID}`) when a message is queued, and `user.password_recovery` (`{method: email}`) when the password changes. Neither holds an address, a code, an ID or a password. A refusal, a silent skip and a wrong try are not audited row by row (ADR-0049 decision 10).
9. **The page** offers two ways: the method that applies and the administrator. The mail step has no box for an address. For a password it asks for the code and the new password twice; for an ID it shows "it was sent if the account has a proven address" and offers the administrator.

## Alternatives Considered

### Alternative 0: A switch per method, several on at once (ADR-0049 decision 11)
- **Pros**: A person picks what works for them.
- **Cons**: The installation cannot say how it proves people; each added method widens what an attacker may try; an "all off" state exists.
- **Why not**: The owner decided that the administrator chooses one method and that the app is the default.

### Alternative 1: Show the login ID on the page after a code
- **Pros**: One fewer trip to the mailbox.
- **Cons**: ADR-0044 decision 6 keeps IDs off the page; a code sent to an address would then reveal an ID to whoever reads the mailbox and the page.
- **Why not**: Mailing the ID gives the mailbox's holder what they asked for and the page nothing.

### Alternative 2: Issue a temporary password by mail, like the administrator's reset
- **Pros**: Reuses the reset path.
- **Cons**: A password in a mailbox lives as long as the mail does; the person would not choose their own.
- **Why not**: A short-lived code that is spent on choosing a password leaves nothing usable in the mailbox afterwards.

### Alternative 3: Reuse `email_verifications` for the recovery code
- **Pros**: No new table.
- **Cons**: One code would serve two purposes; entering the proof code of one account's address would reset its password.
- **Why not**: The separation costs one small table and removes a class of mistakes.

### Alternative 4: Answer `429` when a send limit is reached, as the account screen does
- **Pros**: The person learns why nothing came.
- **Cons**: The answer would depend on whether the account has a proven address and has been mailed before.
- **Why not**: It is exactly the probe the page must not allow; the administrator route is the answer to "nothing came".

### Alternative 5: Find the account by address
- **Pros**: A person who forgot both ID and name still gets help.
- **Cons**: Needs a searchable index of sealed addresses and makes the page a way to ask "is this address registered".
- **Why not**: Name (and department) is how the other two ways find a person; the administrator covers the rest.

## Consequences

### Positive
- A person without a signed-in PC can recover alone, and only into a mailbox they have proven.
- The installation has one answer to "how do we know it is them", and later features reuse it.
- The open page learns nothing about accounts, addresses, proofs, locks or send limits.
- The next kind of message needs no migration.

### Negative
- Anyone who knows a login ID and its name can have a code mailed to its holder, up to five messages a day, and by using up the account's sends for the day can stop the holder's own mail way until the 24-hour window passes (the administrator route still works). This follows from ADR-0054's per-account limit and is accepted.
- A person who reaches the mailbox of an account can reset its password. That is the meaning of choosing mail as the method.
- Right after choosing `email`, accounts that have not proven an address can only ask an administrator. The settings screen shows how many have.
- Changing a person's own details with a mailed code (#82) will have to let the first proof of an address happen with the current password alone, or nobody could start.
- The step is for ordinary accounts only; administrators keep to the administrator route and the system administrator's own recovery.

### Risks
- A wrong code for an account that has a live code costs one database write, and for an unknown ID none. The difference could show that an ID has a live code; it is not closed with fake writes because a guess is bounded by five tries per code and by the entrance limits, and it would not make a code guessable.
- A mail server that accepts everything and delivers nothing leaves the person waiting; the page says "if there is a proven address" and offers the administrator.
- The login ID mail text is in the mailbox for good. It holds only the ID, which is not a secret on its own.
