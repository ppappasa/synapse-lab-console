//! The queue every outgoing message goes through, and the tasks that send from it (issue #93,
//! ADR-0054, ADR-0056).
//!
//! A request that needs a message writes one row in its own transaction and returns; a task started
//! with the server sends the rows one at a time through the saved connection ([`crate::mail`] or
//! [`crate::sms`]), so the answer never waits for another server and its timing cannot tell whether
//! a message was sent. Mail and text messages share the table (`mail_outbox`, column `channel`) but
//! have a task each, so a slow gateway does not hold up mail, and limits that count only their own
//! rows. The address or number and the code are sealed in the row only until it is finished; a
//! finished row keeps facts: the kind, the account, the times, how many tries and one fixed failure
//! code. No address, number, text or answer of the other server is ever stored or logged.

use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sqlx::{Sqlite, SqlitePool, Transaction};
use synapse_lab_crypto::{generate_prefixed_id, hmac_sha256_hex};
use tracing::{error, info};
use zeroize::{Zeroize, Zeroizing};

use crate::error::ApiError;
use crate::mail::{self, MailFailure};
use crate::sealed::{open_bytes, seal_bytes};
use crate::sms;
use crate::state::AppState;
use crate::two_factor::Purpose;

/// Tries for one message, the first one included. After the last failed try the row is `FAILED`.
pub const MAX_ATTEMPTS: i64 = 4;

/// Waits before the second, third and fourth try. A longer outage of the server is not
/// worth waiting out: a one-time code is only valid for ten minutes.
const RETRY_DELAYS_SECONDS: [i64; 3] = [30, 120, 600];

/// How long a taken row stays taken. A send is cut off after 30 seconds, so a row still `SENDING`
/// after this was left by a stopped process and may be taken again.
const LEASE_SECONDS: i64 = 120;

/// Messages sent in one pass, so one pass cannot run for long when the queue is full.
const BATCH: usize = 20;

/// How often the task looks at the queue when nothing woke it.
const POLL_INTERVAL: Duration = Duration::from_secs(5);

/// Finished rows are deleted after this long (the facts are only for the settings screen).
const KEEP_FINISHED_SECONDS: i64 = 30 * 24 * 3600;

/// Send limits, apart from the entrance limits of ADR-0052: those count requests, these count what
/// the other server is asked to deliver. Per account, per address or number (several accounts may
/// share one, ADR-0026) and overall, in the last 24 hours, each channel counting only its own rows.
/// The overall limit of text messages is a setting (`sms::DEFAULT_DAILY_LIMIT`). One place to
/// change the others.
pub(crate) const PER_ACCOUNT_DAILY: i64 = 5;
pub(crate) const PER_ADDRESS_DAILY: i64 = 5;
pub(crate) const MAIL_OVERALL_DAILY: i64 = 500;
const WINDOW_SECONDS: i64 = 24 * 3600;

/// How a message travels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Channel {
    Mail,
    Sms,
}

impl Channel {
    fn as_db_str(self) -> &'static str {
        match self {
            Self::Mail => "MAIL",
            Self::Sms => "SMS",
        }
    }

    /// The `method` of the codes sent this way (`verification_codes`).
    fn method(self) -> &'static str {
        match self {
            Self::Mail => "email",
            Self::Sms => "sms",
        }
    }
}

/// What a message is for. Fixes its channel, subject and text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    /// The code that proves an account's email address (ADR-0054 decision 3).
    EmailVerification,
    /// The code that lets someone who forgot a password choose a new one (ADR-0055 decision 3).
    RecoveryPasswordCode,
    /// The login ID of an account, mailed to the address on file (ADR-0055 decision 4).
    RecoveryLoginId,
    /// The code that proves an account's phone number, by text message (ADR-0056 decision 11).
    PhoneVerification,
    /// [`Kind::RecoveryPasswordCode`] by text message (ADR-0056 decision 12).
    RecoveryPasswordCodeText,
    /// [`Kind::RecoveryLoginId`] by text message.
    RecoveryLoginIdText,
}

impl Kind {
    pub(crate) fn as_db_str(self) -> &'static str {
        match self {
            Self::EmailVerification => "EMAIL_VERIFICATION",
            Self::RecoveryPasswordCode => "RECOVERY_PASSWORD_CODE",
            Self::RecoveryLoginId => "RECOVERY_LOGIN_ID",
            Self::PhoneVerification => "PHONE_VERIFICATION",
            Self::RecoveryPasswordCodeText => "RECOVERY_PASSWORD_CODE_SMS",
            Self::RecoveryLoginIdText => "RECOVERY_LOGIN_ID_SMS",
        }
    }

    fn parse(raw: &str) -> Option<Self> {
        match raw {
            "EMAIL_VERIFICATION" => Some(Self::EmailVerification),
            "RECOVERY_PASSWORD_CODE" => Some(Self::RecoveryPasswordCode),
            "RECOVERY_LOGIN_ID" => Some(Self::RecoveryLoginId),
            "PHONE_VERIFICATION" => Some(Self::PhoneVerification),
            "RECOVERY_PASSWORD_CODE_SMS" => Some(Self::RecoveryPasswordCodeText),
            "RECOVERY_LOGIN_ID_SMS" => Some(Self::RecoveryLoginIdText),
            _ => None,
        }
    }

    fn channel(self) -> Channel {
        match self {
            Self::EmailVerification | Self::RecoveryPasswordCode | Self::RecoveryLoginId => {
                Channel::Mail
            }
            Self::PhoneVerification
            | Self::RecoveryPasswordCodeText
            | Self::RecoveryLoginIdText => Channel::Sms,
        }
    }

    /// Subject and text for `value` (a code, or for a login ID message the ID). Mail carries both
    /// languages, since an account has no language setting. A text message has no subject and is
    /// Korean only, short enough to stay one SMS (ADR-0056 decision 7).
    fn render(self, value: &str, valid_minutes: i64) -> (String, String) {
        let code = value;
        match self {
            Self::EmailVerification => (
                "Synapse Lab Console email verification code / 이메일 인증 코드".to_owned(),
                format!(
                    "Your Synapse Lab Console email verification code is: {code}\n\
                     It is valid for {valid_minutes} minutes. If you did not ask for it, ignore \
                     this message.\n\n\
                     Synapse Lab Console 이메일 인증 코드: {code}\n\
                     {valid_minutes}분 동안 유효합니다. 요청하지 않으셨다면 이 메일을 무시하세요.\n"
                ),
            ),
            Self::RecoveryPasswordCode => (
                "Synapse Lab Console password reset code / 비밀번호 재설정 코드".to_owned(),
                format!(
                    "Your Synapse Lab Console password reset code is: {code}\n\
                     It is valid for {valid_minutes} minutes. If you did not ask for it, ignore \
                     this message: your password has not been changed.\n\n\
                     Synapse Lab Console 비밀번호 재설정 코드: {code}\n\
                     {valid_minutes}분 동안 유효합니다. 요청하지 않으셨다면 이 메일을 무시하세요. \
                     비밀번호는 바뀌지 않았습니다.\n"
                ),
            ),
            Self::RecoveryLoginId => (
                "Synapse Lab Console login ID / 로그인 아이디 안내".to_owned(),
                format!(
                    "Your Synapse Lab Console login ID is: {value}\n\
                     If you did not ask for it, you can ignore this message.\n\n\
                     Synapse Lab Console 로그인 아이디: {value}\n\
                     요청하지 않으셨다면 이 메일을 무시하세요.\n"
                ),
            ),
            Self::PhoneVerification => (
                String::new(),
                format!("[Synapse Lab] 인증번호 {code} ({valid_minutes}분 안에 입력)"),
            ),
            Self::RecoveryPasswordCodeText => (
                String::new(),
                format!(
                    "[Synapse Lab] 비밀번호 재설정 인증번호 {code} ({valid_minutes}분 안에 입력)"
                ),
            ),
            Self::RecoveryLoginIdText => (
                String::new(),
                format!("[Synapse Lab] 로그인 아이디: {value}"),
            ),
        }
    }
}

/// What a row seals: where to send and the value to put in the text (a code or a login ID).
/// `code` is the name rows made before ADR-0055 used.
#[derive(Serialize, Deserialize)]
struct Envelope {
    to: String,
    #[serde(alias = "code")]
    value: String,
}

impl Drop for Envelope {
    fn drop(&mut self) {
        self.to.zeroize();
        self.value.zeroize();
    }
}

/// Keeps the `adehone:v1:` prefix of stored-data labels (ADR-0046).
fn aad(id: &str) -> Vec<u8> {
    format!("adehone:v1:mail-outbox:{id}").into_bytes()
}

/// A keyed hash of the address, to count sends per address without keeping the address. The
/// address is lower-cased first.
pub(crate) fn recipient_mac(state: &AppState, address: &str) -> Result<String, ApiError> {
    hmac_sha256_hex(
        state.hmac_secret.as_ref(),
        &format!(
            "synapse-lab:v1:mail-recipient:{}",
            address.trim().to_lowercase()
        ),
    )
    .map_err(ApiError::internal_from("hmac mail recipient"))
}

/// The same for a phone number, over its international form, so two spellings are one number.
pub(crate) fn sms_recipient_mac(state: &AppState, international: &str) -> Result<String, ApiError> {
    hmac_sha256_hex(
        state.hmac_secret.as_ref(),
        &format!("synapse-lab:v1:sms-recipient:{international}"),
    )
    .map_err(ApiError::internal_from("hmac sms recipient"))
}

/// One message to queue.
pub(crate) struct NewMessage<'a> {
    pub kind: Kind,
    pub user_id: &'a str,
    /// The email address, or the phone number as it is stored: it is written the gateway's way
    /// when it is sent.
    pub to: &'a str,
    /// [`recipient_mac`] or [`sms_recipient_mac`] of `to`.
    pub recipient_mac: &'a str,
    /// What the text carries: the six-digit code, or the login ID for [`Kind::RecoveryLoginId`]
    /// and [`Kind::RecoveryLoginIdText`].
    pub value: &'a str,
    /// Seconds after which the message is no longer worth sending.
    pub ttl_seconds: i64,
}

fn limit_reached(frees_at: Option<i64>, now: i64) -> ApiError {
    let wait = frees_at
        .map(|created_at| created_at + WINDOW_SECONDS - now)
        .unwrap_or(1)
        .max(1);
    ApiError::too_many_attempts(wait as u64)
}

/// Refuses (`429`) when sending this way to this account, this address or number, or anyone has
/// reached its daily limit; `overall_cap` is the last of these. Every queued or finished row of the
/// channel counts, a failed one too: asking the other server costs the same.
pub(crate) async fn check_send_limits_tx(
    tx: &mut Transaction<'_, Sqlite>,
    channel: Channel,
    user_id: &str,
    recipient_mac: &str,
    overall_cap: i64,
    now: i64,
) -> Result<(), ApiError> {
    let since = now - WINDOW_SECONDS;
    for (sql, key, cap) in [
        (
            "SELECT created_at FROM mail_outbox \
             WHERE channel = ?1 AND created_at > ?2 AND user_id = ?3",
            Some(user_id),
            PER_ACCOUNT_DAILY,
        ),
        (
            "SELECT created_at FROM mail_outbox \
             WHERE channel = ?1 AND created_at > ?2 AND recipient_mac = ?3",
            Some(recipient_mac),
            PER_ADDRESS_DAILY,
        ),
        (
            "SELECT created_at FROM mail_outbox WHERE channel = ?1 AND created_at > ?2",
            None,
            overall_cap,
        ),
    ] {
        let (count, frees_at) = count_since(tx, sql, channel, since, key, cap).await?;
        if count >= cap {
            return Err(limit_reached(frees_at, now));
        }
    }
    Ok(())
}

/// How many rows `sql` finds, and the time of the one whose leaving the window brings the count
/// under `cap` (with the count above a lowered limit that is not the oldest one).
async fn count_since(
    tx: &mut Transaction<'_, Sqlite>,
    sql: &str,
    channel: Channel,
    since: i64,
    key: Option<&str>,
    cap: i64,
) -> Result<(i64, Option<i64>), ApiError> {
    let counted = format!(
        "WITH sent AS ({sql}) SELECT (SELECT COUNT(*) FROM sent), \
         (SELECT created_at FROM sent ORDER BY created_at LIMIT 1 \
          OFFSET MAX((SELECT COUNT(*) FROM sent) - {cap}, 0))"
    );
    let mut query = sqlx::query_as::<_, (i64, Option<i64>)>(&counted)
        .bind(channel.as_db_str())
        .bind(since);
    if let Some(key) = key {
        query = query.bind(key);
    }
    query
        .fetch_one(&mut **tx)
        .await
        .map_err(ApiError::internal_from("count queued messages"))
}

/// Queues one message inside the caller's transaction. The caller has checked the limits and wakes
/// the channel's task after the commit ([`AppState::wake_mail_outbox`],
/// [`AppState::wake_sms_outbox`]).
pub(crate) async fn enqueue_tx(
    tx: &mut Transaction<'_, Sqlite>,
    state: &AppState,
    message: &NewMessage<'_>,
    now: i64,
) -> Result<String, ApiError> {
    let id = generate_prefixed_id("mob");
    let envelope = Zeroizing::new(
        serde_json::to_vec(&Envelope {
            to: message.to.to_owned(),
            value: message.value.to_owned(),
        })
        .map_err(ApiError::internal_from("encode mail envelope"))?,
    );
    let sealed = seal_bytes(state, &aad(&id), &envelope)?;
    sqlx::query(
        r#"INSERT INTO mail_outbox
           (id, kind, channel, user_id, recipient_mac, message_sealed, status, attempts,
            next_attempt_at, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'QUEUED', 0, ?, ?, ?)"#,
    )
    .bind(&id)
    .bind(message.kind.as_db_str())
    .bind(message.kind.channel().as_db_str())
    .bind(message.user_id)
    .bind(message.recipient_mac)
    .bind(&sealed)
    .bind(now)
    .bind(now + message.ttl_seconds)
    .bind(now)
    .execute(&mut **tx)
    .await
    .map_err(ApiError::internal_from("queue mail"))?;
    Ok(id)
}

/// Drops what an account has waiting: messages not yet sent are finished as `account_changed`
/// without ever being sent, and the codes waiting to be entered are deleted. `changed` is the
/// channel whose address or number changed; `None` drops both, for a deleted account. So a code is
/// never sent to somewhere the account no longer has.
pub(crate) async fn discard_for_user_tx(
    tx: &mut Transaction<'_, Sqlite>,
    user_id: &str,
    changed: Option<Channel>,
    now: i64,
) -> Result<(), ApiError> {
    for channel in [Channel::Mail, Channel::Sms] {
        if changed.is_some_and(|only| only != channel) {
            continue;
        }
        sqlx::query(
            r#"UPDATE mail_outbox
               SET status = 'FAILED', message_sealed = NULL, finished_at = ?,
                   failure = 'account_changed'
               WHERE user_id = ? AND channel = ? AND status IN ('QUEUED', 'SENDING')"#,
        )
        .bind(now)
        .bind(user_id)
        .bind(channel.as_db_str())
        .execute(&mut **tx)
        .await
        .map_err(ApiError::internal_from("discard queued messages"))?;
        sqlx::query("DELETE FROM verification_codes WHERE user_id = ? AND method = ?")
            .bind(user_id)
            .bind(channel.method())
            .execute(&mut **tx)
            .await
            .map_err(ApiError::internal_from("discard verification codes"))?;
        if channel == Channel::Mail {
            sqlx::query("DELETE FROM email_verifications WHERE user_id = ?")
                .bind(user_id)
                .execute(&mut **tx)
                .await
                .map_err(ApiError::internal_from("discard email verification"))?;
        }
    }
    Ok(())
}

/// Drops what waits on a way of recovery that is not the method in use: the recovery messages of
/// this channel not yet sent and the codes sent through it. Proofs stay, and so does a code that
/// is proving a phone number (`email_verifications` is apart already).
pub(crate) async fn discard_recovery_tx(
    tx: &mut Transaction<'_, Sqlite>,
    channel: Channel,
    now: i64,
) -> Result<(), ApiError> {
    let kinds = match channel {
        Channel::Mail => [Kind::RecoveryPasswordCode, Kind::RecoveryLoginId],
        Channel::Sms => [Kind::RecoveryPasswordCodeText, Kind::RecoveryLoginIdText],
    };
    sqlx::query(
        r#"UPDATE mail_outbox
           SET status = 'FAILED', message_sealed = NULL, finished_at = ?, failure = 'method_changed'
           WHERE kind IN (?, ?) AND status IN ('QUEUED', 'SENDING')"#,
    )
    .bind(now)
    .bind(kinds[0].as_db_str())
    .bind(kinds[1].as_db_str())
    .execute(&mut **tx)
    .await
    .map_err(ApiError::internal_from("discard queued recovery messages"))?;
    sqlx::query("DELETE FROM verification_codes WHERE method = ? AND purpose <> ?")
        .bind(channel.method())
        .bind(Purpose::PhoneVerification.as_str())
        .execute(&mut **tx)
        .await
        .map_err(ApiError::internal_from("discard recovery codes"))?;
    Ok(())
}

/// The state of a queued message as the account holder may see it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Delivery {
    Queued,
    Sent,
    Failed,
}

pub(crate) async fn delivery_of(db: &SqlitePool, id: &str) -> Result<Option<Delivery>, ApiError> {
    let status: Option<(String,)> = sqlx::query_as("SELECT status FROM mail_outbox WHERE id = ?")
        .bind(id)
        .fetch_optional(db)
        .await
        .map_err(ApiError::internal_from("read queued mail"))?;
    Ok(status.map(|(s,)| match s.as_str() {
        "SENT" => Delivery::Sent,
        "FAILED" => Delivery::Failed,
        _ => Delivery::Queued,
    }))
}

/// Counts for a connection's settings screen. Facts only.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Summary {
    pub queued: i64,
    pub sent_last_24h: i64,
    pub failed_last_24h: i64,
    /// Messages made in the last 24 hours, whatever became of them: what the overall limit counts.
    pub counted_last_24h: i64,
    /// The fixed code of the most recent failure, if any message ever failed.
    pub last_failure: Option<String>,
}

pub(crate) async fn summary(
    db: &SqlitePool,
    channel: Channel,
    now: i64,
) -> Result<Summary, ApiError> {
    let since = now - WINDOW_SECONDS;
    let (queued, sent, failed, counted): (i64, i64, i64, i64) = sqlx::query_as(
        r#"SELECT
             COALESCE(SUM(status IN ('QUEUED', 'SENDING')), 0),
             COALESCE(SUM(status = 'SENT' AND finished_at > ?1), 0),
             COALESCE(SUM(status = 'FAILED' AND finished_at > ?1), 0),
             COALESCE(SUM(created_at > ?1), 0)
           FROM mail_outbox WHERE channel = ?2"#,
    )
    .bind(since)
    .bind(channel.as_db_str())
    .fetch_one(db)
    .await
    .map_err(ApiError::internal_from("summarize mail outbox"))?;
    let last_failure: Option<(Option<String>,)> = sqlx::query_as(
        "SELECT failure FROM mail_outbox WHERE channel = ? AND status = 'FAILED' \
         ORDER BY finished_at DESC, id DESC LIMIT 1",
    )
    .bind(channel.as_db_str())
    .fetch_optional(db)
    .await
    .map_err(ApiError::internal_from("read last send failure"))?;
    Ok(Summary {
        queued,
        sent_last_24h: sent,
        failed_last_24h: failed,
        counted_last_24h: counted,
        last_failure: last_failure.and_then(|(f,)| f),
    })
}

/// How long to wait after the `attempts`-th try (1-based) failed.
fn retry_delay(attempts: i64) -> i64 {
    let index = (attempts - 1).clamp(0, RETRY_DELAYS_SECONDS.len() as i64 - 1) as usize;
    RETRY_DELAYS_SECONDS[index]
}

/// A refused recipient will be refused again; everything else may pass on a later try.
fn worth_retrying(failure: MailFailure) -> bool {
    !matches!(failure, MailFailure::Rejected)
}

struct Taken {
    id: String,
    kind: String,
    attempts: i64,
    sealed: Option<String>,
    expires_at: i64,
}

/// Takes the next due row of a channel, in one statement so two passes cannot take the same row.
async fn take_next(db: &SqlitePool, channel: Channel, now: i64) -> Result<Option<Taken>, ApiError> {
    let row: Option<(String, String, i64, Option<String>, i64)> = sqlx::query_as(
        r#"UPDATE mail_outbox
           SET status = 'SENDING', attempts = attempts + 1, next_attempt_at = ?1
           WHERE id = (SELECT id FROM mail_outbox
                       WHERE channel = ?3 AND status IN ('QUEUED', 'SENDING')
                             AND next_attempt_at <= ?2
                       ORDER BY next_attempt_at, id LIMIT 1)
           RETURNING id, kind, attempts, message_sealed, expires_at"#,
    )
    .bind(now + LEASE_SECONDS)
    .bind(now)
    .bind(channel.as_db_str())
    .fetch_optional(db)
    .await
    .map_err(ApiError::internal_from("take queued message"))?;
    Ok(row.map(|(id, kind, attempts, sealed, expires_at)| Taken {
        id,
        kind,
        attempts,
        sealed,
        expires_at,
    }))
}

/// A text message left `SENDING` by a stopped process may already have reached the gateway, so it
/// is ended instead of sent again (ADR-0056 decision 9). Mail is taken again.
async fn end_interrupted_texts(db: &SqlitePool, now: i64) -> Result<(), ApiError> {
    sqlx::query(
        r#"UPDATE mail_outbox
           SET status = 'FAILED', message_sealed = NULL, finished_at = ?1, failure = 'interrupted'
           WHERE channel = ?2 AND status = 'SENDING' AND next_attempt_at <= ?1"#,
    )
    .bind(now)
    .bind(Channel::Sms.as_db_str())
    .execute(db)
    .await
    .map_err(ApiError::internal_from("end interrupted texts"))?;
    Ok(())
}

async fn finish(
    db: &SqlitePool,
    id: &str,
    status: &str,
    failure: Option<&str>,
    now: i64,
) -> Result<(), ApiError> {
    sqlx::query(
        r#"UPDATE mail_outbox
           SET status = ?, message_sealed = NULL, finished_at = ?, failure = ?
           WHERE id = ?"#,
    )
    .bind(status)
    .bind(now)
    .bind(failure)
    .bind(id)
    .execute(db)
    .await
    .map_err(ApiError::internal_from("finish queued mail"))?;
    Ok(())
}

async fn retry_later(db: &SqlitePool, id: &str, failure: &str, at: i64) -> Result<(), ApiError> {
    sqlx::query(
        "UPDATE mail_outbox SET status = 'QUEUED', next_attempt_at = ?, failure = ? WHERE id = ?",
    )
    .bind(at)
    .bind(failure)
    .bind(id)
    .execute(db)
    .await
    .map_err(ApiError::internal_from("requeue mail"))?;
    Ok(())
}

/// A taken row whose message can still be sent, opened.
struct Ready {
    id: String,
    kind: Kind,
    attempts: i64,
    expires_at: i64,
    envelope: Envelope,
}

impl Ready {
    /// Whole minutes the code still works, for the text.
    fn valid_minutes(&self, now: i64) -> i64 {
        ((self.expires_at - now).max(60) + 59) / 60
    }
}

/// Opens a taken row. One that cannot be sent any more (expired, of an unknown kind or emptied) is
/// finished and `None` comes back.
async fn open_row(state: &AppState, job: Taken, now: i64) -> Result<Option<Ready>, ApiError> {
    if job.expires_at <= now {
        finish(&state.db, &job.id, "FAILED", Some("expired"), now).await?;
        return Ok(None);
    }
    let Some(kind) = Kind::parse(&job.kind) else {
        finish(&state.db, &job.id, "FAILED", Some("unknown_kind"), now).await?;
        return Ok(None);
    };
    let Some(sealed) = job.sealed.as_deref() else {
        finish(&state.db, &job.id, "FAILED", Some("discarded"), now).await?;
        return Ok(None);
    };
    let opened = open_bytes(state, &aad(&job.id), sealed)?;
    let envelope: Envelope =
        serde_json::from_slice(&opened).map_err(ApiError::internal_from("decode mail envelope"))?;
    Ok(Some(Ready {
        id: job.id,
        kind,
        attempts: job.attempts,
        expires_at: job.expires_at,
        envelope,
    }))
}

/// A send that did not work: the fixed code and whether another try is allowed.
struct Failed {
    code: &'static str,
    retry: bool,
}

/// Records what a try came to.
async fn conclude(
    state: &AppState,
    job: &Ready,
    outcome: Result<(), Failed>,
) -> Result<(), ApiError> {
    let after = state.clock.now_unix();
    match outcome {
        Ok(()) => finish(&state.db, &job.id, "SENT", None, after).await,
        Err(failed) if failed.retry && job.attempts < MAX_ATTEMPTS => {
            let at = after + retry_delay(job.attempts);
            retry_later(&state.db, &job.id, failed.code, at).await
        }
        Err(failed) => finish(&state.db, &job.id, "FAILED", Some(failed.code), after).await,
    }
}

/// Sends every mail that is due, up to a batch, and returns how many it handled. A row whose
/// message expired, whose connection is gone or whose recipient was refused is finished, never
/// retried. No transaction is open while the mail server is used.
pub async fn process_due(state: &AppState) -> Result<usize, ApiError> {
    let mut handled = 0;
    for _ in 0..BATCH {
        let now = state.clock.now_unix();
        let Some(job) = take_next(&state.db, Channel::Mail, now).await? else {
            break;
        };
        handled += 1;
        let Some(job) = open_row(state, job, now).await? else {
            continue;
        };
        let stored = mail::load(&state.db).await?;
        if !stored.is_configured() {
            finish(&state.db, &job.id, "FAILED", Some("not_configured"), now).await?;
            continue;
        }
        let config = mail::config_from_stored(state, &stored)?;
        let (subject, body) = job.kind.render(&job.envelope.value, job.valid_minutes(now));
        let outcome = mail::send_message(&config, &job.envelope.to, &subject, &body).await;
        drop(config);
        let outcome = outcome.map_err(|failure| Failed {
            code: failure.code(),
            retry: worth_retrying(failure),
        });
        conclude(state, &job, outcome).await?;
    }
    Ok(handled)
}

/// The same for text messages. A message is retried only when it certainly did not go out
/// (ADR-0056 decision 9), and the number is written the gateway's way at this moment.
pub async fn process_due_sms(state: &AppState) -> Result<usize, ApiError> {
    let mut handled = 0;
    for _ in 0..BATCH {
        let now = state.clock.now_unix();
        end_interrupted_texts(&state.db, now).await?;
        let Some(job) = take_next(&state.db, Channel::Sms, now).await? else {
            break;
        };
        handled += 1;
        let Some(job) = open_row(state, job, now).await? else {
            continue;
        };
        let stored = sms::load(&state.db).await?;
        if !stored.is_configured() {
            finish(&state.db, &job.id, "FAILED", Some("not_configured"), now).await?;
            continue;
        }
        let config = sms::config_from_stored(state, &stored)?;
        let Some(to) =
            sms::convert_number(&job.envelope.to, &config.country_code, config.number_format)
        else {
            finish(
                &state.db,
                &job.id,
                "FAILED",
                Some("unsupported_number"),
                now,
            )
            .await?;
            continue;
        };
        let to = Zeroizing::new(to);
        let (_, text) = job.kind.render(&job.envelope.value, job.valid_minutes(now));
        let text = Zeroizing::new(text);
        let outcome = sms::send(&config, &to, &text, &job.id).await;
        drop(config);
        let outcome = outcome.map_err(|failure| Failed {
            code: failure.code(),
            retry: failure.certainly_unsent(),
        });
        conclude(state, &job, outcome).await?;
    }
    Ok(handled)
}

/// Deletes what is no longer needed: finished rows older than a month, and codes that expired long
/// ago.
pub async fn sweep(state: &AppState) -> Result<(), ApiError> {
    let now = state.clock.now_unix();
    sqlx::query("DELETE FROM mail_outbox WHERE finished_at IS NOT NULL AND finished_at < ?")
        .bind(now - KEEP_FINISHED_SECONDS)
        .execute(&state.db)
        .await
        .map_err(ApiError::internal_from("sweep mail outbox"))?;
    sqlx::query("DELETE FROM email_verifications WHERE expires_at < ?")
        .bind(now - 600)
        .execute(&state.db)
        .await
        .map_err(ApiError::internal_from("sweep email verifications"))?;
    sqlx::query("DELETE FROM verification_codes WHERE expires_at < ?")
        .bind(now - 600)
        .execute(&state.db)
        .await
        .map_err(ApiError::internal_from("sweep verification codes"))?;
    Ok(())
}

/// Starts the task that sends queued mail, for as long as the server lives. It runs a pass when
/// woken by a new message and otherwise every few seconds.
pub fn spawn(state: Arc<AppState>) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        loop {
            match process_due(&state).await {
                Ok(0) => {}
                Ok(count) => info!(count, "handled queued mail"),
                Err(err) => error!(code = %err.body.code, "mail pass failed; retrying later"),
            }
            tokio::select! {
                _ = state.mail_outbox_wake.notified() => {}
                _ = tokio::time::sleep(POLL_INTERVAL) => {}
            }
        }
    })
}

/// The same for text messages, apart from mail so a slow gateway does not hold it up.
pub fn spawn_sms(state: Arc<AppState>) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        loop {
            match process_due_sms(&state).await {
                Ok(0) => {}
                Ok(count) => info!(count, "handled queued texts"),
                Err(err) => error!(code = %err.body.code, "text pass failed; retrying later"),
            }
            tokio::select! {
                _ = state.sms_outbox_wake.notified() => {}
                _ = tokio::time::sleep(POLL_INTERVAL) => {}
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_grow_and_stay_at_the_last_value() {
        assert_eq!(retry_delay(1), 30);
        assert_eq!(retry_delay(2), 120);
        assert_eq!(retry_delay(3), 600);
        assert_eq!(retry_delay(4), 600);
        assert_eq!(retry_delay(0), 30);
    }

    #[test]
    fn only_a_refused_recipient_is_not_tried_again() {
        assert!(!worth_retrying(MailFailure::Rejected));
        for f in [
            MailFailure::ConnectFailed,
            MailFailure::Timeout,
            MailFailure::TlsFailed,
            MailFailure::AuthFailed,
            MailFailure::Other,
        ] {
            assert!(worth_retrying(f));
        }
    }

    #[test]
    fn a_limit_tells_when_the_oldest_send_leaves_the_window() {
        let err = limit_reached(Some(1_000), 1_000 + 3_600);
        assert_eq!(
            err.retry_after_seconds,
            Some((WINDOW_SECONDS - 3_600) as u64)
        );
        // Never zero, so a client does not retry at once.
        assert_eq!(
            limit_reached(Some(0), WINDOW_SECONDS + 5).retry_after_seconds,
            Some(1)
        );
    }

    #[test]
    fn the_recovery_texts_carry_the_code_and_the_login_id() {
        let (subject, body) = Kind::RecoveryPasswordCode.render("654321", 10);
        assert!(subject.contains("password reset"));
        assert!(body.contains("654321") && body.contains("10 minutes") && body.contains("10분"));
        assert!(body.contains("has not been changed"));
        let (subject, body) = Kind::RecoveryLoginId.render("alice.dev", 10);
        assert!(subject.contains("login ID"));
        assert!(body.contains("alice.dev"));
        // The ID message names no time: an ID does not expire.
        assert!(!body.contains("minutes"));
    }

    #[test]
    fn a_text_message_fits_one_sms() {
        let (subject, body) = Kind::PhoneVerification.render("123456", 10);
        assert!(subject.is_empty());
        assert!(body.contains("123456") && body.contains("10분"));
        // Korean carriers count two bytes for a Hangul syllable and one for ASCII.
        let bytes: usize = body.chars().map(|c| if c.is_ascii() { 1 } else { 2 }).sum();
        assert!(bytes <= 90, "{bytes}");
        assert_eq!(Kind::PhoneVerification.channel(), Channel::Sms);

        let (subject, code) = Kind::RecoveryPasswordCodeText.render("123456", 10);
        assert!(subject.is_empty());
        assert!(code.contains("인증번호 123456") && code.contains("비밀번호"));
        // The longest login ID the signup rules allow is 32 characters.
        let login_id = "a".repeat(32);
        let (_, id) = Kind::RecoveryLoginIdText.render(&login_id, 10);
        assert!(id.contains(&login_id));
        for text in [code, id] {
            let bytes: usize = text.chars().map(|c| if c.is_ascii() { 1 } else { 2 }).sum();
            assert!(bytes <= 90, "{bytes}");
        }
        assert_eq!(Kind::RecoveryPasswordCodeText.channel(), Channel::Sms);
        assert_eq!(Kind::RecoveryLoginIdText.channel(), Channel::Sms);
    }

    #[test]
    fn every_kind_is_found_again_by_the_name_it_is_stored_under() {
        for kind in [
            Kind::EmailVerification,
            Kind::RecoveryPasswordCode,
            Kind::RecoveryLoginId,
            Kind::PhoneVerification,
            Kind::RecoveryPasswordCodeText,
            Kind::RecoveryLoginIdText,
        ] {
            assert_eq!(Kind::parse(kind.as_db_str()), Some(kind));
        }
        assert_eq!(Kind::parse("SOMETHING_ELSE"), None);
    }

    #[test]
    fn rows_sealed_before_the_rename_still_open() {
        let old: Envelope =
            serde_json::from_str(r#"{"to":"a@b.example","code":"123456"}"#).unwrap();
        assert_eq!(old.value, "123456");
    }

    #[test]
    fn the_verification_text_carries_the_code_and_the_minutes() {
        let (subject, body) = Kind::EmailVerification.render("123456", 10);
        assert!(subject.contains("verification"));
        assert!(body.contains("123456"));
        assert!(body.contains("10 minutes") && body.contains("10분"));
    }
}
