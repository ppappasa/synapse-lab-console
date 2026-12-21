-- Text messages on the send queue, the overall daily limit and proven phone numbers (issue #93,
-- ADR-0056).
--
-- `mail_outbox` carries both channels and keeps its name; `channel` is `MAIL` or `SMS`, checked in
-- code as `kind` is. `sms_settings.daily_limit` is the most text messages in 24 hours, changed with
-- the gateway settings. `verification_codes.outbox_id` names the queued message a code went out
-- in, so the account screen can say whether it was sent. A phone number is proven the way an email
-- address is: a keyed hash of the account and the international form of the number, so any change
-- of the number drops the mark.
ALTER TABLE mail_outbox ADD COLUMN channel TEXT NOT NULL DEFAULT 'MAIL';
CREATE INDEX IF NOT EXISTS idx_mail_outbox_channel_created ON mail_outbox(channel, created_at);

ALTER TABLE sms_settings ADD COLUMN daily_limit INTEGER NOT NULL DEFAULT 200;

ALTER TABLE verification_codes ADD COLUMN outbox_id TEXT;

ALTER TABLE users ADD COLUMN phone_verified_mac TEXT;
ALTER TABLE users ADD COLUMN phone_verified_at TEXT;
