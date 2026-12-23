//! Proof that the phone number on an account is the account holder's (issue #93, ADR-0056
//! decision 11).
//!
//! The twin of [`super::email_verification`]: the account holder asks, on `설정 > 계정`, for a
//! six-digit code to be texted to the number on file and enters it. The code goes through the text
//! queue, is valid for ten minutes, takes five tries and is used once; it is kept in
//! `verification_codes` with its own purpose, so it proves nothing but the number. The mark covers
//! the international form of the number: spelling it differently keeps it, any other number drops
//! it, whoever typed that number. Nothing here logs or audits a number or a code.

use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde_json::json;
use synapse_lab_crypto::generate_six_digit_code;
use synapse_lab_domain::format_unix_utc;

use super::email_verification::{
    invalid_code, CODE_TTL_SECONDS, MAX_WRONG_TRIES, RESEND_INTERVAL_SECONDS,
};
use crate::auth_extractors::{record_audit_tx, AdminAuth};
use crate::contact::{self, Contact};
use crate::dto::*;
use crate::error::ApiError;
use crate::extract::ApiJson;
use crate::mail_outbox::{self, Channel, Delivery, Kind, NewMessage};
use crate::sms;
use crate::state::AppState;
use crate::two_factor::Purpose;
use crate::verification::{self, CodeAttempt, CodeCheck, Method, NewCode};

/// What the account screen shows about the number on file.
pub(crate) async fn state_of(
    state: &AppState,
    user_id: &str,
    contact: &Contact,
    stored_mark: Option<&str>,
) -> Result<AccountContactVerificationDto, ApiError> {
    let gateway = sms::load(&state.db).await?;
    let international = contact
        .phone
        .as_deref()
        .and_then(|number| gateway.international(number));
    let verified =
        contact::phone_is_verified(state, user_id, international.as_deref(), stored_mark);
    let available = gateway.is_available() && contact.phone.is_some();
    let mut pending = None;
    if let (false, Some(number)) = (verified, international.as_deref()) {
        let now = state.clock.now_unix();
        let waiting =
            verification::waiting_code(&state.db, user_id, Purpose::PhoneVerification).await?;
        if let Some(code) = waiting {
            if code.expires_at > now
                && code.destination_mac == contact::phone_mac(state, user_id, number)?
            {
                let delivery = match code.outbox_id.as_deref() {
                    Some(id) => mail_outbox::delivery_of(&state.db, id).await?,
                    None => None,
                };
                pending = Some(ContactVerificationPendingDto {
                    delivery: match delivery.unwrap_or(Delivery::Queued) {
                        Delivery::Queued => "QUEUED",
                        Delivery::Sent => "SENT",
                        Delivery::Failed => "FAILED",
                    }
                    .to_owned(),
                    expires_at: format_unix_utc(code.expires_at),
                    resend_after_seconds: (code.created_at + RESEND_INTERVAL_SECONDS - now).max(0)
                        as u64,
                });
            }
        }
    }
    Ok(AccountContactVerificationDto {
        verified,
        available,
        pending,
    })
}

/// Queues a six-digit code for the phone number on file. Answers at once: it says the code was
/// queued, not that it arrived. A new request replaces the code before it, and is refused for a
/// minute after the last one and beyond the daily send limits.
#[utoipa::path(
    post,
    path = "/admin/api/auth/account/phone-verification",
    tag = "admin-auth",
    responses(
        (status = 202, description = "The code was queued for the number on file", body = ContactVerificationRequestResponse),
        (status = 401, description = "Admin session missing or expired", body = ErrorBody),
        (status = 403, description = "Missing or invalid CSRF token", body = ErrorBody),
        (status = 409, description = "`phone_not_registered`, `phone_already_verified`, `sms_unavailable` (no tested SMS gateway) or `unsupported_number` (the gateway's number format cannot write the number)", body = ErrorBody),
        (status = 429, description = "A code was asked for a minute ago, or a daily send limit is reached (`too_many_attempts`, `Retry-After`)", body = ErrorBody)
    )
)]
pub async fn admin_phone_verification_request(
    State(state): State<Arc<AppState>>,
    admin: AdminAuth,
) -> Result<(StatusCode, Json<ContactVerificationRequestResponse>), ApiError> {
    let now = state.clock.now_unix();
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(ApiError::internal_from("begin phone verification tx"))?;
    // Writing first takes the write lock, so the checks below cannot change before the insert.
    sqlx::query("UPDATE users SET version = version WHERE id = ?")
        .bind(&admin.user_id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal_from(
            "lock account for phone verification",
        ))?;
    let (sealed, mark): (Option<String>, Option<String>) =
        sqlx::query_as("SELECT contact_sealed, phone_verified_mac FROM users WHERE id = ?")
            .bind(&admin.user_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(ApiError::internal_from("load account contact"))?;
    let own = contact::open(
        &state,
        &contact::user_aad(&admin.user_id),
        sealed.as_deref(),
    )?
    .unwrap_or_default();
    let Some(phone) = own.phone.as_deref() else {
        return Err(ApiError::conflict(
            "phone_not_registered",
            "This account has no phone number",
        ));
    };
    let gateway = sms::load(&mut *tx).await?;
    let international = gateway.international(phone);
    if contact::phone_is_verified(
        &state,
        &admin.user_id,
        international.as_deref(),
        mark.as_deref(),
    ) {
        return Err(ApiError::conflict(
            "phone_already_verified",
            "The phone number is already verified",
        ));
    }
    if !gateway.is_available() {
        return Err(ApiError::conflict(
            "sms_unavailable",
            "Text messages are not set up on this server",
        ));
    }
    let (Some(international), Some(_)) = (international, gateway.gateway_number(phone)) else {
        return Err(ApiError::conflict(
            "unsupported_number",
            "The gateway's number format cannot write this number",
        ));
    };
    let last =
        verification::issued_at_tx(&mut tx, &admin.user_id, Purpose::PhoneVerification).await?;
    if let Some(created_at) = last {
        let wait = created_at + RESEND_INTERVAL_SECONDS - now;
        if wait > 0 {
            return Err(ApiError::too_many_attempts(wait as u64));
        }
    }
    let recipient = mail_outbox::sms_recipient_mac(&state, &international)?;
    mail_outbox::check_send_limits_tx(
        &mut tx,
        Channel::Sms,
        &admin.user_id,
        &recipient,
        gateway.daily_limit,
        now,
    )
    .await?;

    let code = generate_six_digit_code();
    let outbox_id = mail_outbox::enqueue_tx(
        &mut tx,
        &state,
        &NewMessage {
            kind: Kind::PhoneVerification,
            user_id: &admin.user_id,
            to: phone,
            recipient_mac: &recipient,
            value: &code,
            ttl_seconds: CODE_TTL_SECONDS,
        },
        now,
    )
    .await?;
    verification::save_code_tx(
        &mut tx,
        &state,
        &NewCode {
            user_id: &admin.user_id,
            purpose: Purpose::PhoneVerification,
            method: Method::Sms,
            destination_mac: &contact::phone_mac(&state, &admin.user_id, &international)?,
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
        Some(&admin.user_id),
        "account.phone_verification_request",
        "user",
        Some(&admin.user_id),
        None,
        "SUCCESS",
        Some(&json!({ "channel": "sms" })),
    )
    .await?;
    tx.commit()
        .await
        .map_err(ApiError::internal_from("commit phone verification"))?;
    state.wake_sms_outbox();
    Ok((
        StatusCode::ACCEPTED,
        Json(ContactVerificationRequestResponse {
            expires_at: format_unix_utc(now + CODE_TTL_SECONDS),
            resend_after_seconds: RESEND_INTERVAL_SECONDS as u64,
        }),
    ))
}

/// Checks the code and marks the number on file as verified. A wrong code, an expired one and one
/// meant for another number all answer the same `400 verification_code_invalid`; the fifth wrong
/// try deletes the code, so a new one has to be asked for.
#[utoipa::path(
    post,
    path = "/admin/api/auth/account/phone-verification/confirm",
    tag = "admin-auth",
    request_body = ContactVerificationConfirmRequest,
    responses(
        (status = 200, description = "Verified; the account as it now stands", body = AdminAccountResponse),
        (status = 400, description = "The code is not six digits (`validation_error`), or wrong, expired or used up (`verification_code_invalid`, `details.remainingAttempts` while tries are left)", body = ErrorBody),
        (status = 401, description = "Admin session missing or expired", body = ErrorBody),
        (status = 403, description = "Missing or invalid CSRF token", body = ErrorBody)
    )
)]
pub async fn admin_phone_verification_confirm(
    State(state): State<Arc<AppState>>,
    admin: AdminAuth,
    ApiJson(req): ApiJson<ContactVerificationConfirmRequest>,
) -> Result<Json<AdminAccountResponse>, ApiError> {
    let code = req.code.trim();
    if code.len() != 6 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return Err(
            ApiError::bad_request("validation_error", "The code is six digits")
                .with_details(json!({ "field": "code" })),
        );
    }
    let now = state.clock.now_unix();
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(ApiError::internal_from("begin phone confirm tx"))?;
    sqlx::query("UPDATE users SET version = version WHERE id = ?")
        .bind(&admin.user_id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal_from("lock account for phone confirm"))?;
    let sealed: Option<String> =
        sqlx::query_scalar("SELECT contact_sealed FROM users WHERE id = ?")
            .bind(&admin.user_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(ApiError::internal_from("load account contact"))?;
    let own = contact::open(
        &state,
        &contact::user_aad(&admin.user_id),
        sealed.as_deref(),
    )?
    .unwrap_or_default();
    let gateway = sms::load(&mut *tx).await?;
    let current_number = match own.phone.as_deref().and_then(|p| gateway.international(p)) {
        Some(number) => Some(contact::phone_mac(&state, &admin.user_id, &number)?),
        None => None,
    };
    let checked = verification::check_code_tx(
        &mut tx,
        &state,
        &CodeAttempt {
            user_id: &admin.user_id,
            purpose: Purpose::PhoneVerification,
            destination_mac: current_number.as_deref(),
            code,
            max_wrong: MAX_WRONG_TRIES,
        },
        now,
    )
    .await?;
    let verified = checked == CodeCheck::Right;
    if verified {
        sqlx::query("UPDATE users SET phone_verified_mac = ?, phone_verified_at = ? WHERE id = ?")
            .bind(&current_number)
            .bind(format_unix_utc(now))
            .bind(&admin.user_id)
            .execute(&mut *tx)
            .await
            .map_err(ApiError::internal_from("mark phone verified"))?;
        verification::delete_code_tx(&mut tx, &admin.user_id, Purpose::PhoneVerification).await?;
    }
    record_audit_tx(
        &mut tx,
        now,
        Some(&admin.user_id),
        if verified {
            "account.phone_verified"
        } else {
            "account.phone_verification_failed"
        },
        "user",
        Some(&admin.user_id),
        None,
        if verified { "SUCCESS" } else { "FAILURE" },
        Some(&json!({ "channel": "sms" })),
    )
    .await?;
    // Committed whatever the answer is: a wrong try must count even though it is refused.
    tx.commit()
        .await
        .map_err(ApiError::internal_from("commit phone confirm"))?;
    match checked {
        CodeCheck::Right => super::admin::load_own_account(&state, &admin.user_id)
            .await
            .map(Json),
        CodeCheck::Refused { remaining } => Err(invalid_code(remaining)),
    }
}
