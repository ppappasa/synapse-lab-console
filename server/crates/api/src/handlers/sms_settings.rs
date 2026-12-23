//! `설정 > 연동` SMS gateway (issue #93, ADR-0056). `SYSTEM_ADMIN` only, a reason and a recent
//! password re-authentication for every change, secrets sealed at rest and never returned, and
//! every change audited without values.

use std::collections::BTreeMap;
use std::sync::Arc;

use axum::extract::State;
use axum::Json;
use serde_json::json;
use synapse_lab_crypto::generate_prefixed_id;
use synapse_lab_domain::{format_unix_utc, validate_mandatory_reason, validate_phone, AdminRole};

use crate::auth_extractors::{record_audit_tx, AdminAuth};
use crate::dto::*;
use crate::error::ApiError;
use crate::extract::ApiJson;
use crate::mail;
use crate::mail_outbox::{self, Channel};
use crate::sms::{self, NumberFormat, SmsFailure, StoredSms};
use crate::state::AppState;

/// Least time between two test sends. Each one is a real, billed message.
const TEST_MIN_INTERVAL_SECONDS: i64 = 10;

async fn dto(state: &AppState, stored: &StoredSms) -> Result<AdminSmsSettingsDto, ApiError> {
    let outbox = mail_outbox::summary(&state.db, Channel::Sms, state.clock.now_unix()).await?;
    Ok(AdminSmsSettingsDto {
        version: stored.version,
        configured: stored.is_configured(),
        available: stored.is_available(),
        url: stored.url.clone(),
        headers: stored.headers.clone(),
        body_format: stored.body_format.clone(),
        json_body: (stored.body_format.as_deref() == Some("JSON"))
            .then(|| stored.body.clone())
            .flatten(),
        form_fields: stored.form_fields()?,
        secret_names: stored.secrets_sealed.keys().cloned().collect(),
        success_pointer: stored.success_pointer.clone(),
        success_values: stored.success_values.clone(),
        country_code: stored.country_code.clone(),
        number_format: stored.number_format.clone(),
        ca_pem: stored.ca_pem.clone(),
        tested_at: stored.tested_at.clone(),
        updated_at: stored.updated_at.clone(),
        daily_limit: stored.daily_limit,
        messages_last_24_hours: outbox.counted_last_24h,
        outbox: AdminOutboxDto {
            queued: outbox.queued,
            sent_last_24_hours: outbox.sent_last_24h,
            failed_last_24_hours: outbox.failed_last_24h,
            last_failure: outbox.last_failure,
        },
    })
}

fn version_conflict() -> ApiError {
    ApiError::conflict("version_conflict", "Settings were modified concurrently")
}

fn field_error(field: &'static str, message: &'static str) -> ApiError {
    ApiError::bad_request("validation_error", message).with_details(json!({ "field": field }))
}

fn encode<T: serde::Serialize>(value: &T) -> Result<String, ApiError> {
    serde_json::to_string(value).map_err(ApiError::internal_from("encode sms settings"))
}

/// Reads the SMS gateway. No secret value is part of the answer.
#[utoipa::path(
    get,
    path = "/admin/api/settings/sms",
    tag = "admin-system",
    responses(
        (status = 200, description = "The saved gateway, or an empty one", body = AdminSmsSettingsDto),
        (status = 403, description = "Requires SystemAdmin", body = ErrorBody)
    )
)]
pub async fn admin_sms_settings_get(
    State(state): State<Arc<AppState>>,
    admin: AdminAuth,
) -> Result<Json<AdminSmsSettingsDto>, ApiError> {
    admin.require_role(&[AdminRole::SystemAdmin])?;
    let stored = sms::load(&state.db).await?;
    Ok(Json(dto(&state, &stored).await?))
}

/// Saves the SMS gateway. Needs a recent re-authentication and a reason. The saved test result is
/// cleared, so the gateway counts as available only after a new test send, unless only the daily
/// limit changed. A saved secret is kept only while the scheme, host and port stay the same.
#[utoipa::path(
    put,
    path = "/admin/api/settings/sms",
    tag = "admin-system",
    request_body = AdminSmsSettingsUpdateRequest,
    responses(
        (status = 200, description = "Saved", body = AdminSmsSettingsDto),
        (status = 400, description = "A field is invalid", body = ErrorBody),
        (status = 403, description = "Requires SystemAdmin and recent reauth", body = ErrorBody),
        (status = 409, description = "Version conflict", body = ErrorBody)
    )
)]
pub async fn admin_sms_settings_update(
    State(state): State<Arc<AppState>>,
    admin: AdminAuth,
    ApiJson(req): ApiJson<AdminSmsSettingsUpdateRequest>,
) -> Result<Json<AdminSmsSettingsDto>, ApiError> {
    admin.require_role(&[AdminRole::SystemAdmin])?;
    let now = state.clock.now_unix();
    admin.require_recent_reauth(now)?;

    let url = req.url.trim().to_owned();
    let target = sms::parse_url(&url)?;
    let headers = sms::validate_headers(&req.headers)?;
    let (body_format, body, stored_body) = match req.body_format.as_str() {
        "JSON" => {
            let raw = req.json_body.as_deref().unwrap_or("").trim();
            ("JSON", sms::validate_json_body(raw)?, raw.to_owned())
        }
        "FORM" => {
            let body = sms::validate_form_fields(&req.form_fields)?;
            let stored = match &body {
                sms::Body::Form(fields) => encode(fields)?,
                sms::Body::Json(value) => encode(value)?,
            };
            ("FORM", body, stored)
        }
        _ => return Err(field_error("bodyFormat", "bodyFormat must be JSON or FORM")),
    };
    sms::check_secret_count(req.secrets.len())?;
    let mut secrets = Vec::with_capacity(req.secrets.len());
    for secret in &req.secrets {
        let name = sms::validate_secret_name(&secret.name)?;
        if secrets.iter().any(|(n, _)| *n == name) {
            return Err(field_error("secrets", "secret names must be distinct"));
        }
        let value = secret
            .value
            .as_deref()
            .map(sms::validate_secret_value)
            .transpose()?;
        secrets.push((name, value));
    }
    let names: Vec<&str> = secrets.iter().map(|(n, _)| n.as_str()).collect();
    sms::check_placeholders(&headers, &body, &names)?;
    if !target.is_https() && !secrets.is_empty() {
        return Err(field_error("url", "a secret needs an https address"));
    }
    let success = sms::validate_success_rule(req.success_pointer.as_deref(), &req.success_values)?;
    let country_code = sms::validate_country_code(&req.country_code)?;
    let number_format = NumberFormat::parse(&req.number_format).ok_or_else(|| {
        field_error(
            "numberFormat",
            "numberFormat must be NATIONAL, INTERNATIONAL or INTERNATIONAL_NO_PLUS",
        )
    })?;
    let ca_pem = mail::validate_ca_pem(req.ca_pem.as_deref().unwrap_or(""))?;
    if let Some(pem) = ca_pem.as_deref() {
        if !target.is_https() {
            return Err(field_error(
                "caPem",
                "a CA certificate needs an https address",
            ));
        }
        sms::check_ca_usable(pem)?;
    }
    let daily_limit = req.daily_limit.map(sms::validate_daily_limit).transpose()?;
    let reason = validate_mandatory_reason(Some(&req.reason))?;

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(ApiError::internal_from("begin sms settings tx"))?;
    // Writing first takes the write lock, so the version checked is the one replaced.
    sqlx::query("UPDATE sms_settings SET version = version WHERE id = 1")
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal_from("lock sms settings"))?;
    let current = sms::load(&mut *tx).await?;
    if current.version != req.version {
        return Err(version_conflict());
    }

    // A saved secret never follows the address to another server: whoever changes it must know the
    // value.
    let same_origin = match current.url.as_deref() {
        Some(saved) => sms::parse_url(saved)
            .map_err(ApiError::internal_from("stored sms url"))?
            .same_origin(&target),
        None => false,
    };
    let mut sealed = BTreeMap::new();
    let mut secrets_typed = false;
    for (name, value) in &secrets {
        let entry = match value {
            Some(value) => {
                secrets_typed = true;
                sms::seal_secret(&state, name, value)?
            }
            None => match current.secrets_sealed.get(name) {
                Some(saved) if same_origin => saved.clone(),
                Some(_) => {
                    return Err(field_error(
                        "secrets",
                        "type every secret again when the address of the gateway changes",
                    ))
                }
                None => return Err(field_error("secrets", "a new secret needs a value")),
            },
        };
        sealed.insert(name.clone(), entry);
    }

    let success_pointer = success.as_ref().map(|r| r.pointer.clone());
    let success_values = success.map(|r| r.values).unwrap_or_default();
    let mut changed: Vec<&str> = Vec::new();
    let mut note = |name: &'static str, differs: bool| {
        if differs {
            changed.push(name);
        }
    };
    note("url", current.url.as_deref() != Some(url.as_str()));
    note("headers", encode(&current.headers)? != encode(&headers)?);
    note(
        "bodyFormat",
        current.body_format.as_deref() != Some(body_format),
    );
    note(
        "body",
        current.body.as_deref() != Some(stored_body.as_str()),
    );
    note(
        "secrets",
        secrets_typed || !current.secrets_sealed.keys().eq(sealed.keys()),
    );
    note(
        "successRule",
        current.success_pointer != success_pointer || current.success_values != success_values,
    );
    note(
        "countryCode",
        current.country_code.as_deref() != Some(country_code.as_str()),
    );
    note(
        "numberFormat",
        current.number_format.as_deref() != Some(number_format.as_db_str()),
    );
    note("caPem", current.ca_pem != ca_pem);
    let daily_limit = daily_limit.unwrap_or(current.daily_limit);
    note("dailyLimit", current.daily_limit != daily_limit);
    let created = !current.is_configured();
    // The test proved how messages are sent, which the limit does not change.
    let keeps_test = !created && changed == ["dailyLimit"];

    sqlx::query(
        r#"UPDATE sms_settings
           SET url = ?, headers = ?, body_format = ?, body = ?, secrets_sealed = ?,
               success_pointer = ?, success_values = ?, country_code = ?, number_format = ?,
               ca_pem = ?, daily_limit = ?, version = ?,
               tested_at = CASE WHEN ? THEN tested_at END, updated_by = ?, updated_at = ?
           WHERE id = 1"#,
    )
    .bind(&url)
    .bind(encode(&headers)?)
    .bind(body_format)
    .bind(&stored_body)
    .bind(encode(&sealed)?)
    .bind(&success_pointer)
    .bind(encode(&success_values)?)
    .bind(&country_code)
    .bind(number_format.as_db_str())
    .bind(&ca_pem)
    .bind(daily_limit)
    .bind(current.version + 1)
    .bind(keeps_test)
    .bind(&admin.user_id)
    .bind(format_unix_utc(now))
    .execute(&mut *tx)
    .await
    .map_err(ApiError::internal_from("save sms settings"))?;
    record_audit_tx(
        &mut tx,
        now,
        Some(&admin.user_id),
        if created {
            "settings.sms_create"
        } else {
            "settings.sms_update"
        },
        "policy",
        Some("sms_settings"),
        None,
        "SUCCESS",
        Some(&json!({ "changed": changed, "reason": reason })),
    )
    .await?;
    let saved = sms::load(&mut *tx).await?;
    tx.commit()
        .await
        .map_err(ApiError::internal_from("commit sms settings"))?;
    Ok(Json(dto(&state, &saved).await?))
}

/// Removes the SMS gateway, including the sealed secrets.
#[utoipa::path(
    delete,
    path = "/admin/api/settings/sms",
    tag = "admin-system",
    request_body = AdminSmsSettingsDeleteRequest,
    responses(
        (status = 200, description = "Removed", body = AdminSmsSettingsDto),
        (status = 400, description = "Reason missing or too long", body = ErrorBody),
        (status = 403, description = "Requires SystemAdmin and recent reauth", body = ErrorBody),
        (status = 404, description = "Nothing is saved", body = ErrorBody),
        (status = 409, description = "Version conflict", body = ErrorBody)
    )
)]
pub async fn admin_sms_settings_delete(
    State(state): State<Arc<AppState>>,
    admin: AdminAuth,
    ApiJson(req): ApiJson<AdminSmsSettingsDeleteRequest>,
) -> Result<Json<AdminSmsSettingsDto>, ApiError> {
    admin.require_role(&[AdminRole::SystemAdmin])?;
    let now = state.clock.now_unix();
    admin.require_recent_reauth(now)?;
    let reason = validate_mandatory_reason(Some(&req.reason))?;

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(ApiError::internal_from("begin sms delete tx"))?;
    sqlx::query("UPDATE sms_settings SET version = version WHERE id = 1")
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal_from("lock sms settings"))?;
    let current = sms::load(&mut *tx).await?;
    if current.version != req.version {
        return Err(version_conflict());
    }
    if !current.is_configured() {
        return Err(ApiError::not_found());
    }
    sqlx::query(
        r#"UPDATE sms_settings
           SET url = NULL, headers = NULL, body_format = NULL, body = NULL, secrets_sealed = NULL,
               success_pointer = NULL, success_values = NULL, country_code = NULL,
               number_format = NULL, ca_pem = NULL, daily_limit = ?, version = ?,
               tested_at = NULL, updated_by = ?, updated_at = ?
           WHERE id = 1"#,
    )
    .bind(sms::DEFAULT_DAILY_LIMIT)
    .bind(current.version + 1)
    .bind(&admin.user_id)
    .bind(format_unix_utc(now))
    .execute(&mut *tx)
    .await
    .map_err(ApiError::internal_from("delete sms settings"))?;
    record_audit_tx(
        &mut tx,
        now,
        Some(&admin.user_id),
        "settings.sms_delete",
        "policy",
        Some("sms_settings"),
        None,
        "SUCCESS",
        Some(&json!({ "reason": reason })),
    )
    .await?;
    let saved = sms::load(&mut *tx).await?;
    tx.commit()
        .await
        .map_err(ApiError::internal_from("commit sms delete"))?;
    Ok(Json(dto(&state, &saved).await?))
}

/// Sends one real test message through the saved gateway. A pass marks the settings as tested. The
/// number is not stored or logged; the audit record holds only the result.
#[utoipa::path(
    post,
    path = "/admin/api/settings/sms/test",
    tag = "admin-system",
    request_body = AdminSmsTestRequest,
    responses(
        (status = 200, description = "The test ran; `ok` says whether it passed", body = AdminSmsTestResponse),
        (status = 400, description = "Not a phone number, or one the gateway's number format cannot write (`unsupported_number`)", body = ErrorBody),
        (status = 403, description = "Requires SystemAdmin and recent reauth", body = ErrorBody),
        (status = 409, description = "Not set up, or the version changed", body = ErrorBody),
        (status = 429, description = "A test was sent a moment ago", body = ErrorBody)
    )
)]
pub async fn admin_sms_settings_test(
    State(state): State<Arc<AppState>>,
    admin: AdminAuth,
    ApiJson(req): ApiJson<AdminSmsTestRequest>,
) -> Result<Json<AdminSmsTestResponse>, ApiError> {
    admin.require_role(&[AdminRole::SystemAdmin])?;
    let now = state.clock.now_unix();
    admin.require_recent_reauth(now)?;
    let phone =
        validate_phone(&req.to).map_err(|_| field_error("to", "to must be one phone number"))?;

    let stored = sms::load(&state.db).await?;
    if stored.version != req.version {
        return Err(version_conflict());
    }
    let config = sms::config_from_stored(&state, &stored)?;
    let to = sms::convert_number(&phone, &config.country_code, config.number_format).ok_or_else(
        || {
            ApiError::bad_request(
                "unsupported_number",
                "The gateway's number format cannot write this number",
            )
        },
    )?;
    state.sms_test_guard.claim(now, TEST_MIN_INTERVAL_SECONDS)?;

    // No transaction is open while the network is used.
    let outcome = sms::send(&config, &to, sms::TEST_TEXT, &generate_prefixed_id("sms")).await;
    drop(config);

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(ApiError::internal_from("begin sms test tx"))?;
    if outcome.is_ok() {
        // Only the version that was tested is marked; a save in between keeps its cleared mark.
        sqlx::query("UPDATE sms_settings SET tested_at = ? WHERE id = 1 AND version = ?")
            .bind(format_unix_utc(now))
            .bind(stored.version)
            .execute(&mut *tx)
            .await
            .map_err(ApiError::internal_from("mark sms tested"))?;
    }
    record_audit_tx(
        &mut tx,
        now,
        Some(&admin.user_id),
        "settings.sms_test",
        "policy",
        Some("sms_settings"),
        None,
        if outcome.is_ok() {
            "SUCCESS"
        } else {
            "FAILURE"
        },
        Some(&json!({ "failure": outcome.err().map(SmsFailure::code) })),
    )
    .await?;
    let after = sms::load(&mut *tx).await?;
    tx.commit()
        .await
        .map_err(ApiError::internal_from("commit sms test"))?;
    Ok(Json(AdminSmsTestResponse {
        ok: outcome.is_ok(),
        failure: outcome.err().map(|f| f.code().to_owned()),
        settings: dto(&state, &after).await?,
    }))
}
