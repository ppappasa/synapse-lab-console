//! Finding a forgotten password or login ID on the open pages by a code sent to the person: by
//! mail (issue #83, ADR-0055) or by text message (issue #93, ADR-0056 decision 12), whichever
//! method the installation chose.
//!
//! The server sends a six-digit code (password) or the login ID itself to the address or number
//! **on file**, never to anything typed on the page, and only when its holder proved it
//! ([`crate::contact::email_is_verified`], [`crate::contact::phone_is_verified`]). Nothing here may
//! tell a caller whether an account, an address, a number or a proof exists, so:
//!
//! - the first step answers the same `202`, with the same numbers, for every input that passed the
//!   entrance limit and the shape checks; what it does is done **after** the answer, in a task of
//!   its own, so the time it takes says nothing either;
//! - an account that does not qualify (unknown, not active, an administrator, no usable
//!   connection, an unproven address or number), a send limit that was reached and a code asked
//!   for a moment ago all end silently, and the page keeps offering the request to an
//!   administrator;
//! - the second step answers one `400 recovery_code_invalid` for a wrong, expired, used up or
//!   never issued code, and for a login ID that has none.
//!
//! Nothing logs or audits an address, a number, a code, a login ID or a password.

use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde_json::json;
use sqlx::{Sqlite, Transaction};
use synapse_lab_crypto::{generate_six_digit_code, hash_password, verify_password};
use synapse_lab_domain::{format_unix_utc, validate_password};
use tracing::Instrument;
use zeroize::Zeroizing;

use super::email_verification::{CODE_TTL_SECONDS, MAX_WRONG_TRIES, RESEND_INTERVAL_SECONDS};
use super::recovery::{required_text, MAX_LOGIN_ID_CHARS, MAX_TEXT_CHARS};
use crate::auth_extractors::record_audit_tx;
use crate::client_ip::ClientIp;
use crate::contact;
use crate::dto::*;
use crate::entry_limit::{refuse, Entry};
use crate::error::ApiError;
use crate::extract::ApiJson;
use crate::mail_outbox::{self, Channel, Kind, NewMessage};
use crate::sms;
use crate::state::AppState;
use crate::two_factor::Purpose;
use crate::verification::{self, CodeAttempt, CodeCheck, Method, NewCode};

fn invalid_code() -> ApiError {
    ApiError::bad_request(
        "recovery_code_invalid",
        "The code is wrong or has expired; ask for a new one",
    )
}

/// The two ways a code or a login ID reaches its person. One of them at most is in use.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Way {
    Mail,
    Sms,
}

impl Way {
    fn method(self) -> Method {
        match self {
            Way::Mail => Method::Email,
            Way::Sms => Method::Sms,
        }
    }

    fn channel(self) -> Channel {
        match self {
            Way::Mail => Channel::Mail,
            Way::Sms => Channel::Sms,
        }
    }

    fn code_kind(self) -> Kind {
        match self {
            Way::Mail => Kind::RecoveryPasswordCode,
            Way::Sms => Kind::RecoveryPasswordCodeText,
        }
    }

    fn login_id_kind(self) -> Kind {
        match self {
            Way::Mail => Kind::RecoveryLoginId,
            Way::Sms => Kind::RecoveryLoginIdText,
        }
    }

    fn queued_action(self) -> &'static str {
        match self {
            Way::Mail => "user.recovery_mail_queued",
            Way::Sms => "user.recovery_sms_queued",
        }
    }

    fn wake(self, state: &AppState) {
        match self {
            Way::Mail => state.wake_mail_outbox(),
            Way::Sms => state.wake_sms_outbox(),
        }
    }

    /// The installation's state, the same for everybody, so refusing on it tells nothing about
    /// accounts. A way exists only while its method is the one in use.
    async fn require_on(self, state: &AppState) -> Result<(), ApiError> {
        if verification::effective(state).await? == self.method() {
            return Ok(());
        }
        Err(match self {
            Way::Mail => ApiError::forbidden(
                "recovery_mail_unavailable",
                "Recovery by mail is not set up on this server",
            ),
            Way::Sms => ApiError::forbidden(
                "recovery_sms_unavailable",
                "Recovery by text message is not set up on this server",
            ),
        })
    }
}

/// The address or number on file that its holder proved.
struct Proven {
    /// Where to send, as it is stored.
    to: Zeroizing<String>,
    /// The keyed hash a code sent there is tied to.
    destination_mac: String,
    /// The keyed hash the send limits count by.
    recipient_mac: String,
    /// The most messages this way takes in a day, for everybody together.
    overall_cap: i64,
    /// False for a number the gateway's format cannot write.
    sendable: bool,
}

/// The proven address or number of an account for this way, else `None`.
async fn proven_contact(
    state: &AppState,
    tx: &mut Transaction<'_, Sqlite>,
    user_id: &str,
    way: Way,
) -> Result<Option<Proven>, ApiError> {
    let (sealed, email_mark, phone_mark): (Option<String>, Option<String>, Option<String>) =
        sqlx::query_as(
            "SELECT contact_sealed, email_verified_mac, phone_verified_mac FROM users WHERE id = ?",
        )
        .bind(user_id)
        .fetch_one(&mut **tx)
        .await
        .map_err(ApiError::internal_from("load recovery contact"))?;
    let own =
        contact::open(state, &contact::user_aad(user_id), sealed.as_deref())?.unwrap_or_default();
    match way {
        Way::Mail => {
            if !contact::email_is_verified(state, user_id, &own, email_mark.as_deref()) {
                return Ok(None);
            }
            let Some(address) = own.email.clone().map(Zeroizing::new) else {
                return Ok(None);
            };
            Ok(Some(Proven {
                destination_mac: contact::email_mac(state, user_id, &address)?,
                recipient_mac: mail_outbox::recipient_mac(state, &address)?,
                overall_cap: mail_outbox::MAIL_OVERALL_DAILY,
                sendable: true,
                to: address,
            }))
        }
        Way::Sms => {
            let gateway = sms::load(&mut **tx).await?;
            let Some(number) = own.phone.clone().map(Zeroizing::new) else {
                return Ok(None);
            };
            let international = gateway.international(&number).map(Zeroizing::new);
            let proven = contact::phone_is_verified(
                state,
                user_id,
                international.as_ref().map(|n| n.as_str()),
                phone_mark.as_deref(),
            );
            let Some(international) = international.filter(|_| proven) else {
                return Ok(None);
            };
            Ok(Some(Proven {
                destination_mac: contact::phone_mac(state, user_id, &international)?,
                recipient_mac: mail_outbox::sms_recipient_mac(state, &international)?,
                overall_cap: gateway.daily_limit,
                sendable: gateway.gateway_number(&number).is_some(),
                to: number,
            }))
        }
    }
}

/// The answer to the first step. Fixed numbers: it promises what the page may say, not that a
/// message exists.
fn accepted(with_code: bool) -> (StatusCode, Json<RecoverySendAccepted>) {
    (
        StatusCode::ACCEPTED,
        Json(RecoverySendAccepted {
            code_valid_minutes: with_code.then_some((CODE_TTL_SECONDS / 60) as u64),
            resend_after_seconds: RESEND_INTERVAL_SECONDS as u64,
        }),
    )
}

/// A send limit that was reached is not an answer: asking would show whether something was sent. The caller drops the work without a trace.
fn is_send_limit(err: &ApiError) -> bool {
    err.body.code == "too_many_attempts"
}

/// Queues the password code for the one account that matches, when it qualifies. Everything that
/// does not qualify returns `Ok(())` without writing.
async fn queue_password_code(
    state: &AppState,
    way: Way,
    login_id: &str,
    name: &str,
) -> Result<(), ApiError> {
    let now = state.clock.now_unix();
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(ApiError::internal_from("begin recovery send tx"))?;
    // Writing first takes the write lock, so what is read below cannot change before the insert.
    let locked = sqlx::query(
        r#"UPDATE users SET version = version
           WHERE login_id = ? AND name = ? AND status = 'ACTIVE'
             AND NOT EXISTS (SELECT 1 FROM admin_roles ar WHERE ar.user_id = users.id)"#,
    )
    .bind(login_id)
    .bind(name)
    .execute(&mut *tx)
    .await
    .map_err(ApiError::internal_from("lock recovery account"))?;
    if locked.rows_affected() != 1 {
        return Ok(());
    }
    let user_id: String = sqlx::query_scalar("SELECT id FROM users WHERE login_id = ?")
        .bind(login_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(ApiError::internal_from("load recovery account"))?;
    let Some(proven) = proven_contact(state, &mut tx, &user_id, way).await? else {
        return Ok(());
    };
    if !proven.sendable || verification::effective_tx(&mut tx).await? != way.method() {
        return Ok(());
    }
    let last = verification::issued_at_tx(&mut tx, &user_id, Purpose::PasswordRecovery).await?;
    if matches!(last, Some(created_at) if created_at + RESEND_INTERVAL_SECONDS > now) {
        // The code sent a moment ago is still the one that works.
        return Ok(());
    }
    match mail_outbox::check_send_limits_tx(
        &mut tx,
        way.channel(),
        &user_id,
        &proven.recipient_mac,
        proven.overall_cap,
        now,
    )
    .await
    {
        Ok(()) => {}
        Err(err) if is_send_limit(&err) => return Ok(()),
        Err(err) => return Err(err),
    }

    let code = generate_six_digit_code();
    let outbox_id = mail_outbox::enqueue_tx(
        &mut tx,
        state,
        &NewMessage {
            kind: way.code_kind(),
            user_id: &user_id,
            to: &proven.to,
            recipient_mac: &proven.recipient_mac,
            value: &code,
            ttl_seconds: CODE_TTL_SECONDS,
        },
        now,
    )
    .await?;
    verification::save_code_tx(
        &mut tx,
        state,
        &NewCode {
            user_id: &user_id,
            purpose: Purpose::PasswordRecovery,
            method: way.method(),
            destination_mac: &proven.destination_mac,
            code: &code,
            ttl_seconds: CODE_TTL_SECONDS,
            outbox_id: Some(&outbox_id),
        },
        now,
    )
    .await?;
    record_audit_tx(
        &mut tx,
        now,
        // Nobody signed in: whoever typed the ID may be someone else.
        None,
        way.queued_action(),
        "user",
        Some(&user_id),
        None,
        "SUCCESS",
        Some(&json!({ "kind": "PASSWORD_CODE" })),
    )
    .await?;
    tx.commit()
        .await
        .map_err(ApiError::internal_from("commit recovery send"))?;
    way.wake(state);
    Ok(())
}

/// Queues the login ID for the one account that matches the name (and department), when it
/// qualifies.
async fn queue_login_id(
    state: &AppState,
    way: Way,
    name: &str,
    department: Option<&str>,
) -> Result<(), ApiError> {
    let now = state.clock.now_unix();
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(ApiError::internal_from("begin recovery send tx"))?;
    // Only a single match is usable: with two, nobody can tell which person is asking.
    let locked = sqlx::query(
        r#"UPDATE users SET version = version
           WHERE name = ?1 AND status = 'ACTIVE' AND (?2 IS NULL OR department = ?2)
             AND NOT EXISTS (SELECT 1 FROM admin_roles ar WHERE ar.user_id = users.id)"#,
    )
    .bind(name)
    .bind(department)
    .execute(&mut *tx)
    .await
    .map_err(ApiError::internal_from("lock recovery account"))?;
    if locked.rows_affected() != 1 {
        return Ok(());
    }
    let (user_id, login_id): (String, String) = sqlx::query_as(
        r#"SELECT id, login_id FROM users
           WHERE name = ?1 AND status = 'ACTIVE' AND (?2 IS NULL OR department = ?2)
             AND NOT EXISTS (SELECT 1 FROM admin_roles ar WHERE ar.user_id = users.id)"#,
    )
    .bind(name)
    .bind(department)
    .fetch_one(&mut *tx)
    .await
    .map_err(ApiError::internal_from("load recovery account"))?;
    let Some(proven) = proven_contact(state, &mut tx, &user_id, way).await? else {
        return Ok(());
    };
    if !proven.sendable || verification::effective_tx(&mut tx).await? != way.method() {
        return Ok(());
    }
    let recent: Option<(i64,)> = sqlx::query_as(
        "SELECT created_at FROM mail_outbox WHERE user_id = ? AND kind = ? AND created_at > ? LIMIT 1",
    )
    .bind(&user_id)
    .bind(way.login_id_kind().as_db_str())
    .bind(now - RESEND_INTERVAL_SECONDS)
    .fetch_optional(&mut *tx)
    .await
    .map_err(ApiError::internal_from("read last login id message"))?;
    if recent.is_some() {
        return Ok(());
    }
    match mail_outbox::check_send_limits_tx(
        &mut tx,
        way.channel(),
        &user_id,
        &proven.recipient_mac,
        proven.overall_cap,
        now,
    )
    .await
    {
        Ok(()) => {}
        Err(err) if is_send_limit(&err) => return Ok(()),
        Err(err) => return Err(err),
    }
    mail_outbox::enqueue_tx(
        &mut tx,
        state,
        &NewMessage {
            kind: way.login_id_kind(),
            user_id: &user_id,
            to: &proven.to,
            recipient_mac: &proven.recipient_mac,
            value: &login_id,
            ttl_seconds: CODE_TTL_SECONDS,
        },
        now,
    )
    .await?;
    record_audit_tx(
        &mut tx,
        now,
        None,
        way.queued_action(),
        "user",
        Some(&user_id),
        None,
        "SUCCESS",
        Some(&json!({ "kind": "LOGIN_ID" })),
    )
    .await?;
    tx.commit()
        .await
        .map_err(ApiError::internal_from("commit recovery send"))?;
    way.wake(state);
    Ok(())
}

/// Runs the work after the answer has been sent, so the time the answer takes does not depend on
/// whether anything matched. A failure is only logged: the caller was told the same thing.
fn in_background<F>(state: &Arc<AppState>, work: F)
where
    F: std::future::Future<Output = Result<(), ApiError>> + Send + 'static,
{
    let guard = state.begin_recovery_request();
    let work = async move {
        let _guard = guard;
        if let Err(err) = work.await {
            tracing::warn!(code = %err.body.code, "recovery message could not be queued");
        }
    };
    tokio::spawn(work.in_current_span());
}

/// The first step for a forgotten password, either way.
async fn start_password(
    state: &Arc<AppState>,
    client: &ClientIp,
    req: RecoveryPasswordRequest,
    way: Way,
    entry: Entry,
) -> Result<(StatusCode, Json<RecoverySendAccepted>), ApiError> {
    let now = state.clock.now_unix();
    // Before anything is looked up, and counted whether or not the account exists (#97).
    if let Err(blocked) = state
        .entry_limiter
        .admit(now, entry, &client.key(), Some(&req.login_id))
    {
        return Err(refuse(state, entry, client, blocked).await);
    }
    let login_id =
        required_text(&req.login_id, "loginId", MAX_LOGIN_ID_CHARS)?.to_ascii_lowercase();
    let name = required_text(&req.name, "name", MAX_TEXT_CHARS)?;
    way.require_on(state).await?;

    let task_state = Arc::clone(state);
    in_background(state, async move {
        queue_password_code(&task_state, way, &login_id, &name).await
    });
    Ok(accepted(true))
}

/// The first step for a forgotten login ID, either way.
async fn start_login_id(
    state: &Arc<AppState>,
    client: &ClientIp,
    req: RecoveryLoginIdRequest,
    way: Way,
    entry: Entry,
) -> Result<(StatusCode, Json<RecoverySendAccepted>), ApiError> {
    let now = state.clock.now_unix();
    if let Err(blocked) = state
        .entry_limiter
        .admit(now, entry, &client.key(), Some(&req.name))
    {
        return Err(refuse(state, entry, client, blocked).await);
    }
    let name = required_text(&req.name, "name", MAX_TEXT_CHARS)?;
    let department = match req.department.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(d) => Some(required_text(d, "department", MAX_TEXT_CHARS)?),
    };
    way.require_on(state).await?;

    let task_state = Arc::clone(state);
    in_background(state, async move {
        queue_login_id(&task_state, way, &name, department.as_deref()).await
    });
    Ok(accepted(false))
}

/// The second step for a forgotten password, either way.
async fn confirm_password(
    state: &AppState,
    client: &ClientIp,
    req: RecoveryPasswordCodeRequest,
    way: Way,
    entry: Entry,
) -> Result<Json<RecoveryPasswordChanged>, ApiError> {
    let now = state.clock.now_unix();
    if let Err(blocked) = state
        .entry_limiter
        .admit(now, entry, &client.key(), Some(&req.login_id))
    {
        return Err(refuse(state, entry, client, blocked).await);
    }
    // Only the input is looked at until the code is checked, so the shape of the answer cannot
    // depend on an account.
    let login_id =
        required_text(&req.login_id, "loginId", MAX_LOGIN_ID_CHARS)?.to_ascii_lowercase();
    let code = req.code.trim();
    if code.len() != 6 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return Err(
            ApiError::bad_request("validation_error", "The code is six digits")
                .with_details(json!({ "field": "code" })),
        );
    }
    validate_password(&req.new_password, &login_id)?;
    way.require_on(state).await?;
    // Hashed for every well-formed request, so the time does not tell whether the code was right.
    let new_hash = hash_password(&req.new_password)
        .map_err(ApiError::internal_from("hash recovered password"))?;

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(ApiError::internal_from("begin password recovery tx"))?;
    let locked = sqlx::query(
        r#"UPDATE users SET version = version
           WHERE login_id = ? AND status = 'ACTIVE'
             AND NOT EXISTS (SELECT 1 FROM admin_roles ar WHERE ar.user_id = users.id)"#,
    )
    .bind(&login_id)
    .execute(&mut *tx)
    .await
    .map_err(ApiError::internal_from("lock recovery account"))?;
    if locked.rows_affected() != 1 {
        return Err(invalid_code());
    }
    let (user_id, current_hash): (String, Option<String>) =
        sqlx::query_as("SELECT id, password_hash FROM users WHERE login_id = ?")
            .bind(&login_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(ApiError::internal_from("load recovery account"))?;
    // The code counts only while where it went is still proven and on file.
    let destination = proven_contact(state, &mut tx, &user_id, way)
        .await?
        .map(|proven| proven.destination_mac);
    let checked = verification::check_code_tx(
        &mut tx,
        state,
        &CodeAttempt {
            user_id: &user_id,
            purpose: Purpose::PasswordRecovery,
            destination_mac: destination.as_deref(),
            code,
            max_wrong: MAX_WRONG_TRIES,
        },
        now,
    )
    .await?;
    if checked != CodeCheck::Right {
        // A wrong try counts although it is refused, so the writing is committed.
        tx.commit()
            .await
            .map_err(ApiError::internal_from("commit wrong recovery code"))?;
        return Err(invalid_code());
    }

    // The code is right. A password the person already has is refused without spending the code.
    if let Some(current) = current_hash.as_deref() {
        if verify_password(&req.new_password, current) {
            return Err(ApiError::bad_request(
                "validation_error",
                "New password must differ from the current password",
            )
            .with_details(json!({ "field": "newPassword" })));
        }
    }

    let now_iso = format_unix_utc(now);
    sqlx::query(
        r#"UPDATE users
           SET password_hash = ?, must_change_password = 0, temp_password_expires_at = NULL,
               failed_count = 0, locked_until = NULL,
               reauth_failed_count = 0, reauth_locked_until = NULL,
               password_changed_at = ?, version = version + 1
           WHERE id = ?"#,
    )
    .bind(&new_hash)
    .bind(&now_iso)
    .bind(&user_id)
    .execute(&mut *tx)
    .await
    .map_err(ApiError::internal_from("update recovered password"))?;
    sqlx::query(
        "UPDATE app_sessions SET revoked_at = ?, revoke_reason = 'password_reset', grace_response_enc = NULL WHERE user_id = ? AND revoked_at IS NULL",
    )
    .bind(now.to_string())
    .bind(&user_id)
    .execute(&mut *tx)
    .await
    .map_err(ApiError::internal_from("revoke app sessions on password recovery"))?;
    sqlx::query("DELETE FROM admin_sessions WHERE user_id = ?")
        .bind(&user_id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal_from(
            "revoke console sessions on password recovery",
        ))?;
    verification::delete_code_tx(&mut tx, &user_id, Purpose::PasswordRecovery).await?;
    record_audit_tx(
        &mut tx,
        now,
        Some(&user_id),
        "user.password_recovery",
        "user",
        Some(&user_id),
        None,
        "SUCCESS",
        // Never the password itself.
        Some(&json!({ "method": way.method().as_str() })),
    )
    .await?;
    tx.commit()
        .await
        .map_err(ApiError::internal_from("commit password recovery"))?;
    Ok(Json(RecoveryPasswordChanged { changed: true }))
}

/// Mails a code for a new password to the address on file, when it was proven.
#[utoipa::path(
    post,
    path = "/v1/synapse-lab/recovery/password/email",
    tag = "synapse-lab-recovery",
    request_body = RecoveryPasswordRequest,
    responses(
        (status = 202, description = "Accepted; the same answer whether or not anything was queued", body = RecoverySendAccepted),
        (status = 400, description = "Malformed input", body = ErrorBody),
        (status = 403, description = "No tested mail connection (`recovery_mail_unavailable`)", body = ErrorBody),
        (status = 429, description = "Too many attempts from this address, for this ID or overall", body = ErrorBody)
    )
)]
pub async fn v1_recovery_password_mail(
    State(state): State<Arc<AppState>>,
    client: ClientIp,
    ApiJson(req): ApiJson<RecoveryPasswordRequest>,
) -> Result<(StatusCode, Json<RecoverySendAccepted>), ApiError> {
    start_password(&state, &client, req, Way::Mail, Entry::PasswordRecoveryMail).await
}

/// Mails the login ID to the address on file, when it was proven. The page never shows the ID.
#[utoipa::path(
    post,
    path = "/v1/synapse-lab/recovery/login-id/email",
    tag = "synapse-lab-recovery",
    request_body = RecoveryLoginIdRequest,
    responses(
        (status = 202, description = "Accepted; the same answer whether or not anything was queued", body = RecoverySendAccepted),
        (status = 400, description = "Malformed input", body = ErrorBody),
        (status = 403, description = "No tested mail connection (`recovery_mail_unavailable`)", body = ErrorBody),
        (status = 429, description = "Too many attempts from this address, for this name or overall", body = ErrorBody)
    )
)]
pub async fn v1_recovery_login_id_mail(
    State(state): State<Arc<AppState>>,
    client: ClientIp,
    ApiJson(req): ApiJson<RecoveryLoginIdRequest>,
) -> Result<(StatusCode, Json<RecoverySendAccepted>), ApiError> {
    start_login_id(&state, &client, req, Way::Mail, Entry::LoginIdRecoveryMail).await
}

/// Sets the new password with the mailed code. Ends every session of the account. A wrong,
/// expired, used up or never issued code, and a login ID with no code, all answer the same
/// `400 recovery_code_invalid`; the fifth wrong try deletes the code.
#[utoipa::path(
    post,
    path = "/v1/synapse-lab/recovery/password/email/confirm",
    tag = "synapse-lab-recovery",
    request_body = RecoveryPasswordCodeRequest,
    responses(
        (status = 200, description = "The password was changed and every session ended; sign in with it", body = RecoveryPasswordChanged),
        (status = 400, description = "Malformed input or a password the rules refuse (`validation_error`), the new password equals the current one (`validation_error`, the code stays valid), or a code that does not work (`recovery_code_invalid`)", body = ErrorBody),
        (status = 403, description = "No tested mail connection (`recovery_mail_unavailable`)", body = ErrorBody),
        (status = 429, description = "Too many attempts from this address, for this ID or overall", body = ErrorBody)
    )
)]
pub async fn v1_recovery_password_mail_confirm(
    State(state): State<Arc<AppState>>,
    client: ClientIp,
    ApiJson(req): ApiJson<RecoveryPasswordCodeRequest>,
) -> Result<Json<RecoveryPasswordChanged>, ApiError> {
    confirm_password(&state, &client, req, Way::Mail, Entry::PasswordRecoveryCode).await
}

/// Texts a code for a new password to the number on file, when it was proven.
#[utoipa::path(
    post,
    path = "/v1/synapse-lab/recovery/password/sms",
    tag = "synapse-lab-recovery",
    request_body = RecoveryPasswordRequest,
    responses(
        (status = 202, description = "Accepted; the same answer whether or not anything was queued", body = RecoverySendAccepted),
        (status = 400, description = "Malformed input", body = ErrorBody),
        (status = 403, description = "No tested SMS gateway (`recovery_sms_unavailable`)", body = ErrorBody),
        (status = 429, description = "Too many attempts from this address, for this ID or overall", body = ErrorBody)
    )
)]
pub async fn v1_recovery_password_sms(
    State(state): State<Arc<AppState>>,
    client: ClientIp,
    ApiJson(req): ApiJson<RecoveryPasswordRequest>,
) -> Result<(StatusCode, Json<RecoverySendAccepted>), ApiError> {
    start_password(&state, &client, req, Way::Sms, Entry::PasswordRecoverySms).await
}

/// Texts the login ID to the number on file, when it was proven. The page never shows the ID.
#[utoipa::path(
    post,
    path = "/v1/synapse-lab/recovery/login-id/sms",
    tag = "synapse-lab-recovery",
    request_body = RecoveryLoginIdRequest,
    responses(
        (status = 202, description = "Accepted; the same answer whether or not anything was queued", body = RecoverySendAccepted),
        (status = 400, description = "Malformed input", body = ErrorBody),
        (status = 403, description = "No tested SMS gateway (`recovery_sms_unavailable`)", body = ErrorBody),
        (status = 429, description = "Too many attempts from this address, for this name or overall", body = ErrorBody)
    )
)]
pub async fn v1_recovery_login_id_sms(
    State(state): State<Arc<AppState>>,
    client: ClientIp,
    ApiJson(req): ApiJson<RecoveryLoginIdRequest>,
) -> Result<(StatusCode, Json<RecoverySendAccepted>), ApiError> {
    start_login_id(&state, &client, req, Way::Sms, Entry::LoginIdRecoverySms).await
}

/// Sets the new password with the texted code. Ends every session of the account. A wrong,
/// expired, used up or never issued code, and a login ID with no code, all answer the same
/// `400 recovery_code_invalid`; the fifth wrong try deletes the code.
#[utoipa::path(
    post,
    path = "/v1/synapse-lab/recovery/password/sms/confirm",
    tag = "synapse-lab-recovery",
    request_body = RecoveryPasswordCodeRequest,
    responses(
        (status = 200, description = "The password was changed and every session ended; sign in with it", body = RecoveryPasswordChanged),
        (status = 400, description = "Malformed input or a password the rules refuse (`validation_error`), the new password equals the current one (`validation_error`, the code stays valid), or a code that does not work (`recovery_code_invalid`)", body = ErrorBody),
        (status = 403, description = "No tested SMS gateway (`recovery_sms_unavailable`)", body = ErrorBody),
        (status = 429, description = "Too many attempts from this address, for this ID or overall", body = ErrorBody)
    )
)]
pub async fn v1_recovery_password_sms_confirm(
    State(state): State<Arc<AppState>>,
    client: ClientIp,
    ApiJson(req): ApiJson<RecoveryPasswordCodeRequest>,
) -> Result<Json<RecoveryPasswordChanged>, ApiError> {
    confirm_password(
        &state,
        &client,
        req,
        Way::Sms,
        Entry::PasswordRecoverySmsCode,
    )
    .await
}
