-- Recovery by mail on the open pages (issue #83, ADR-0055).
--
-- 1. `mail_outbox` loses the `CHECK (kind IN (...))` it was made with in 0036. SQLite cannot change
--    a CHECK, and every new kind of message would need this rebuild again; the kinds are checked in
--    code (`mail_outbox::Kind::parse`), and a row of a kind the code does not know is finished as
--    `unknown_kind` by the sending task. The rows, their order and their indexes are kept.
-- 2. `verification_codes`: codes sent to prove who is asking, one per account and purpose (today
--    only the mailed code for a forgotten password). It is kept apart from `email_verifications`
--    on purpose: a code that proves an address must never be accepted where a code resets a
--    password. Replaced when asked for again, kept only as a keyed hash tied to the purpose, the
--    account and where it was sent. Five wrong tries delete it.
CREATE TABLE mail_outbox_rebuilt (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    recipient_mac TEXT NOT NULL,
    message_sealed TEXT,
    status TEXT NOT NULL DEFAULT 'QUEUED'
        CHECK (status IN ('QUEUED', 'SENDING', 'SENT', 'FAILED')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    finished_at INTEGER,
    failure TEXT
);

INSERT INTO mail_outbox_rebuilt
    (id, kind, user_id, recipient_mac, message_sealed, status, attempts, next_attempt_at,
     expires_at, created_at, finished_at, failure)
SELECT id, kind, user_id, recipient_mac, message_sealed, status, attempts, next_attempt_at,
       expires_at, created_at, finished_at, failure
FROM mail_outbox;

DROP TABLE mail_outbox;
ALTER TABLE mail_outbox_rebuilt RENAME TO mail_outbox;

CREATE INDEX IF NOT EXISTS idx_mail_outbox_due ON mail_outbox(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_mail_outbox_user ON mail_outbox(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_mail_outbox_recipient ON mail_outbox(recipient_mac, created_at);
CREATE INDEX IF NOT EXISTS idx_mail_outbox_created ON mail_outbox(created_at);

CREATE TABLE IF NOT EXISTS verification_codes (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL,
    method TEXT NOT NULL,
    code_mac TEXT NOT NULL,
    destination_mac TEXT NOT NULL,
    wrong_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, purpose)
);
