//! Finding a forgotten password or login ID on the open pages by mail (issue #83, ADR-0055,
//! ADR-0044 decision 7).
//!
//! The server mails a six-digit code (password) or the login ID itself to the address **on file**,
//! never to anything typed on the page, and only when that address was proven by its holder
//! ([`crate::contact::email_is_verified`], ADR-0054). Nothing here may tell a caller whether an
//! account, an address or a proof exists, so:
//!
//! - the first step answers the same `202`, with the same numbers, for every input that passed the
//!   entrance limit and the shape checks; what it does is done **after** the answer, in a task of
//!   its own, so the time it takes says nothing either;
//! - an account that does not qualify (unknown, not active, an administrator, no mail connection,
//!   an unproven address), a send limit that was reached and a code asked for a moment ago all end
//!   silently, and the page keeps offering the request to an administrator;
//! - the second step answers one `400 recovery_code_invalid` for a wrong, expired, used up or
//!   never issued code, and for a login ID that has none.
//!
//! Nothing logs or audits an address, a code, a login ID or a password.

use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde_json::json;
use synapse_lab_crypto::{generate_six_digit_code, hash_password, verify_password};
use synapse_lab_domain::{format_unix_utc, validate_password};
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
use crate::state::AppState;
use crate::two_factor::Purpose;
use crate::verification::{self, CodeAttempt, CodeCheck, Method, NewCode};

fn invalid_code() -> ApiError {
    ApiError::bad_request(
        "recovery_code_invalid",
        "The code is wrong or has expired; ask for a new one",
    )
}

/// The installation's state, the same for everybody, so refusing on it tells nothing about
/// accounts. Mail recovery exists only while `email` is the method in use.
async fn require_mail_on(state: &AppState) -> Result<(), ApiError> {
    if verification::effective(state).await? == Method::Email {
        Ok(())
    } else {
        Err(ApiError::forbidden(
            "recovery_mail_unavailable",
            "Recovery by mail is not set up on this server",
        ))
    }
}

/// The address on file when its holder proved it, else `None`.
async fn verified_address(
    state: &AppState,
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    user_id: &str,
) -> Result<Option<Zeroizing<String>>, ApiError> {
    let (sealed, mark): (Option<String>, Option<String>) =
        sqlx::query_as("SELECT contact_sealed, email_verified_mac FROM users WHERE id = ?")
            .bind(user_id)
            .fetch_one(&mut **tx)
            .await
            .map_err(|_| ApiError::internal("load recovery contact"))?;
    let own =
        contact::open(state, &contact::user_aad(user_id), sealed.as_deref())?.unwrap_or_default();
    if !contact::email_is_verified(state, user_id, &own, mark.as_deref()) {
        return Ok(None);
    }
    Ok(own.email.clone().map(Zeroizing::new))
}

/// The answer to the first step. Fixed numbers: it promises what the page may say, not that a
/// message exists.
fn mail_accepted(with_code: bool) -> (StatusCode, Json<RecoveryMailAccepted>) {
    (
        StatusCode::ACCEPTED,
        Json(RecoveryMailAccepted {
            code_valid_minutes: with_code.then_some((CODE_TTL_SECONDS / 60) as u64),
            resend_after_seconds: RESEND_INTERVAL_SECONDS as u64,
        }),
    )
}

/// A send limit that was reached is not an answer: asking would show whether an address was
/// mailed. The caller drops the work without a trace.
fn is_send_limit(err: &ApiError) -> bool {
    err.body.code == "too_many_attempts"
}

/// Queues the password code for the one account that matches, when it qualifies. Everything that
/// does not qualify returns `Ok(())` without writing.
async fn queue_password_code(state: &AppState, login_id: &str, name: &str) -> Result<(), ApiError> {
    let now = state.clock.now_unix();
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(|_| ApiError::internal("begin recovery mail tx"))?;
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
    .map_err(|_| ApiError::internal("lock recovery account"))?;
    if locked.rows_affected() != 1 {
        return Ok(());
    }
    let user_id: String = sqlx::query_scalar("SELECT id FROM users WHERE login_id = ?")
        .bind(login_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|_| ApiError::internal("load recovery account"))?;
    let Some(address) = verified_address(state, &mut tx, &user_id).await? else {
        return Ok(());
    };
    if verification::effective_tx(&mut tx).await? != Method::Email {
        return Ok(());
    }
    let last = verification::issued_at_tx(&mut tx, &user_id, Purpose::PasswordRecovery).await?;
    if matches!(last, Some(created_at) if created_at + RESEND_INTERVAL_SECONDS > now) {
        // The code mailed a moment ago is still the one that works.
        return Ok(());
    }
    let recipient = mail_outbox::recipient_mac(state, &address)?;
    match mail_outbox::check_send_limits_tx(
        &mut tx,
        Channel::Mail,
        &user_id,
        &recipient,
        mail_outbox::MAIL_OVERALL_DAILY,
        now,
    )
    .await
    {
        Ok(()) => {}
        Err(err) if is_send_limit(&err) => return Ok(()),
        Err(err) => return Err(err),
    }

    let code = generate_six_digit_code();
    let address_mac = contact::email_mac(state, &user_id, &address)?;
    mail_outbox::enqueue_tx(
        &mut tx,
        state,
        &NewMessage {
            kind: Kind::RecoveryPasswordCode,
            user_id: &user_id,
            to: &address,
            recipient_mac: &recipient,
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
            method: Method::Email,
            destination_mac: &address_mac,
            code: &code,
            ttl_seconds: CODE_TTL_SECONDS,
            outbox_id: None,
        },
        now,
    )
    .await?;
    record_audit_tx(
        &mut tx,
        now,
        // Nobody signed in: whoever typed the ID may be someone else.
        None,
        "user.recovery_mail_queued",
        "user",
        Some(&user_id),
        None,
        "SUCCESS",
        Some(&json!({ "kind": "PASSWORD_CODE" })),
    )
    .await?;
    tx.commit()
        .await
        .map_err(|_| ApiError::internal("commit recovery mail"))?;
    state.wake_mail_outbox();
    Ok(())
}

/// Queues the login ID for the one account that matches the name (and department), when it
/// qualifies.
async fn queue_login_id(
    state: &AppState,
    name: &str,
    department: Option<&str>,
) -> Result<(), ApiError> {
    let now = state.clock.now_unix();
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(|_| ApiError::internal("begin recovery mail tx"))?;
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
    .map_err(|_| ApiError::internal("lock recovery account"))?;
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
    .map_err(|_| ApiError::internal("load recovery account"))?;
    let Some(address) = verified_address(state, &mut tx, &user_id).await? else {
        return Ok(());
    };
    if verification::effective_tx(&mut tx).await? != Method::Email {
        return Ok(());
    }
    let recent: Option<(i64,)> = sqlx::query_as(
        "SELECT created_at FROM mail_outbox WHERE user_id = ? AND kind = ? AND created_at > ? LIMIT 1",
    )
    .bind(&user_id)
    .bind("RECOVERY_LOGIN_ID")
    .bind(now - RESEND_INTERVAL_SECONDS)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("read last login id mail"))?;
    if recent.is_some() {
        return Ok(());
    }
    let recipient = mail_outbox::recipient_mac(state, &address)?;
    match mail_outbox::check_send_limits_tx(
        &mut tx,
        Channel::Mail,
        &user_id,
        &recipient,
        mail_outbox::MAIL_OVERALL_DAILY,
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
            kind: Kind::RecoveryLoginId,
            user_id: &user_id,
            to: &address,
            recipient_mac: &recipient,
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
        "user.recovery_mail_queued",
        "user",
        Some(&user_id),
        None,
        "SUCCESS",
        Some(&json!({ "kind": "LOGIN_ID" })),
    )
    .await?;
    tx.commit()
        .await
        .map_err(|_| ApiError::internal("commit recovery mail"))?;
    state.wake_mail_outbox();
    Ok(())
}

/// Runs the work after the answer has been sent, so the time the answer takes does not depend on
/// whether anything matched. A failure is only logged: the caller was told the same thing.
fn in_background<F>(state: &Arc<AppState>, work: F)
where
    F: std::future::Future<Output = Result<(), ApiError>> + Send + 'static,
{
    let guard = state.begin_recovery_request();
    tokio::spawn(async move {
        let _guard = guard;
        if let Err(err) = work.await {
            tracing::warn!(code = %err.body.code, "recovery mail could not be queued");
        }
    });
}

/// Mails a code for a new password to the address on file, when it was proven.
#[utoipa::path(
    post,
    path = "/v1/synapse-lab/recovery/password/email",
    tag = "synapse-lab-recovery",
    request_body = RecoveryPasswordRequest,
    responses(
        (status = 202, description = "Accepted; the same answer whether or not anything was queued", body = RecoveryMailAccepted),
        (status = 400, description = "Malformed input", body = ErrorBody),
        (status = 403, description = "No tested mail connection (`recovery_mail_unavailable`)", body = ErrorBody),
        (status = 429, description = "Too many attempts from this address, for this ID or overall", body = ErrorBody)
    )
)]
pub async fn v1_recovery_password_mail(
    State(state): State<Arc<AppState>>,
    client: ClientIp,
    ApiJson(req): ApiJson<RecoveryPasswordRequest>,
) -> Result<(StatusCode, Json<RecoveryMailAccepted>), ApiError> {
    let now = state.clock.now_unix();
    // Before anything is looked up, and counted whether or not the account exists (#97).
    if let Err(blocked) = state.entry_limiter.admit(
        now,
        Entry::PasswordRecoveryMail,
        &client.key(),
        Some(&req.login_id),
    ) {
        return Err(refuse(&state, Entry::PasswordRecoveryMail, &client, blocked).await);
    }
    let login_id =
        required_text(&req.login_id, "loginId", MAX_LOGIN_ID_CHARS)?.to_ascii_lowercase();
    let name = required_text(&req.name, "name", MAX_TEXT_CHARS)?;
    require_mail_on(&state).await?;

    let task_state = Arc::clone(&state);
    in_background(&state, async move {
        queue_password_code(&task_state, &login_id, &name).await
    });
    Ok(mail_accepted(true))
}

/// Mails the login ID to the address on file, when it was proven. The page never shows the ID.
#[utoipa::path(
    post,
    path = "/v1/synapse-lab/recovery/login-id/email",
    tag = "synapse-lab-recovery",
    request_body = RecoveryLoginIdRequest,
    responses(
        (status = 202, description = "Accepted; the same answer whether or not anything was queued", body = RecoveryMailAccepted),
        (status = 400, description = "Malformed input", body = ErrorBody),
        (status = 403, description = "No tested mail connection (`recovery_mail_unavailable`)", body = ErrorBody),
        (status = 429, description = "Too many attempts from this address, for this name or overall", body = ErrorBody)
    )
)]
pub async fn v1_recovery_login_id_mail(
    State(state): State<Arc<AppState>>,
    client: ClientIp,
    ApiJson(req): ApiJson<RecoveryLoginIdRequest>,
) -> Result<(StatusCode, Json<RecoveryMailAccepted>), ApiError> {
    let now = state.clock.now_unix();
    if let Err(blocked) = state.entry_limiter.admit(
        now,
        Entry::LoginIdRecoveryMail,
        &client.key(),
        Some(&req.name),
    ) {
        return Err(refuse(&state, Entry::LoginIdRecoveryMail, &client, blocked).await);
    }
    let name = required_text(&req.name, "name", MAX_TEXT_CHARS)?;
    let department = match req.department.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(d) => Some(required_text(d, "department", MAX_TEXT_CHARS)?),
    };
    require_mail_on(&state).await?;

    let task_state = Arc::clone(&state);
    in_background(&state, async move {
        queue_login_id(&task_state, &name, department.as_deref()).await
    });
    Ok(mail_accepted(false))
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
    let now = state.clock.now_unix();
    if let Err(blocked) = state.entry_limiter.admit(
        now,
        Entry::PasswordRecoveryCode,
        &client.key(),
        Some(&req.login_id),
    ) {
        return Err(refuse(&state, Entry::PasswordRecoveryCode, &client, blocked).await);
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
    require_mail_on(&state).await?;
    // Hashed for every well-formed request, so the time does not tell whether the code was right.
    let new_hash = hash_password(&req.new_password)
        .map_err(|_| ApiError::internal("hash recovered password"))?;

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(|_| ApiError::internal("begin password recovery tx"))?;
    let locked = sqlx::query(
        r#"UPDATE users SET version = version
           WHERE login_id = ? AND status = 'ACTIVE'
             AND NOT EXISTS (SELECT 1 FROM admin_roles ar WHERE ar.user_id = users.id)"#,
    )
    .bind(&login_id)
    .execute(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("lock recovery account"))?;
    if locked.rows_affected() != 1 {
        return Err(invalid_code());
    }
    let (user_id, current_hash, sealed, mark): (
        String,
        Option<String>,
        Option<String>,
        Option<String>,
    ) = sqlx::query_as(
        "SELECT id, password_hash, contact_sealed, email_verified_mac FROM users WHERE login_id = ?",
    )
    .bind(&login_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("load recovery account"))?;
    let own =
        contact::open(&state, &contact::user_aad(&user_id), sealed.as_deref())?.unwrap_or_default();
    // The code counts only while the address it went to is still the verified address on file.
    let current_address = if contact::email_is_verified(&state, &user_id, &own, mark.as_deref()) {
        match own.email.as_deref() {
            Some(email) => Some(contact::email_mac(&state, &user_id, email)?),
            None => None,
        }
    } else {
        None
    };
    let checked = verification::check_code_tx(
        &mut tx,
        &state,
        &CodeAttempt {
            user_id: &user_id,
            purpose: Purpose::PasswordRecovery,
            destination_mac: current_address.as_deref(),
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
            .map_err(|_| ApiError::internal("commit wrong recovery code"))?;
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
    .map_err(|_| ApiError::internal("update recovered password"))?;
    sqlx::query(
        "UPDATE app_sessions SET revoked_at = ?, revoke_reason = 'password_reset', grace_response_enc = NULL WHERE user_id = ? AND revoked_at IS NULL",
    )
    .bind(now.to_string())
    .bind(&user_id)
    .execute(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("revoke app sessions on password recovery"))?;
    sqlx::query("DELETE FROM admin_sessions WHERE user_id = ?")
        .bind(&user_id)
        .execute(&mut *tx)
        .await
        .map_err(|_| ApiError::internal("revoke console sessions on password recovery"))?;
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
        Some(&json!({ "method": "email" })),
    )
    .await?;
    tx.commit()
        .await
        .map_err(|_| ApiError::internal("commit password recovery"))?;
    Ok(Json(RecoveryPasswordChanged { changed: true }))
}
