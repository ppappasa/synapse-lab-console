//! How a person proves who they are when a feature asks (ADR-0055 decision 1).
//!
//! An installation uses **one** method at a time, chosen by the system administrator in
//! `설정 > 인증`: the linked client's number match (`app`, ADR-0049), a code by mail (`email`) or
//! by text message (`sms`, ADR-0056). The choice is not about a purpose: password and login ID
//! recovery use it today, and any later feature that has to know who is asking uses the same one
//! ([`Purpose`]). There is no "off": `app` needs no connection and is what applies whenever the
//! chosen method cannot work.
//!
//! This module also keeps the codes of the methods that send one. A code is made for one account
//! and one purpose, so a code asked for one thing never does another.

use sqlx::{Sqlite, SqliteConnection, Transaction};
use synapse_lab_crypto::{hmac_sha256_hex, verify_hmac_sha256_hex};

use crate::error::ApiError;
use crate::mail;
use crate::sms;
use crate::state::AppState;
use crate::two_factor::{load_methods, Purpose};

/// A way of proving who one is. The strings are the contract's method keys (ADR-0049 decision 11).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Method {
    #[default]
    App,
    Email,
    Sms,
}

impl Method {
    /// Every method, in the order the settings screen lists them.
    pub const ALL: [Method; 3] = [Method::App, Method::Email, Method::Sms];

    pub fn as_str(self) -> &'static str {
        match self {
            Method::App => "app",
            Method::Email => "email",
            Method::Sms => "sms",
        }
    }

    pub fn parse(value: &str) -> Option<Method> {
        Method::ALL.into_iter().find(|m| m.as_str() == value)
    }
}

/// Whether `method` can work on this installation now: `app` always, `email` and `sms` while the
/// mail connection or the SMS gateway is saved and its last test passed.
pub(crate) async fn is_available(
    conn: &mut SqliteConnection,
    method: Method,
) -> Result<bool, ApiError> {
    Ok(match method {
        Method::App => true,
        Method::Email => mail::load(&mut *conn).await?.is_available(),
        Method::Sms => sms::load(&mut *conn).await?.is_available(),
    })
}

/// The method that applies: the chosen one while it can work, else `app`.
pub(crate) async fn effective_tx(conn: &mut SqliteConnection) -> Result<Method, ApiError> {
    let chosen = load_methods(&mut *conn).await?.method;
    Ok(if is_available(conn, chosen).await? {
        chosen
    } else {
        Method::App
    })
}

/// [`effective_tx`] for a caller that holds no transaction.
pub(crate) async fn effective(state: &AppState) -> Result<Method, ApiError> {
    let mut conn = state
        .db
        .acquire()
        .await
        .map_err(ApiError::internal_from("acquire for verification method"))?;
    effective_tx(&mut conn).await
}

/// What the keyed hash of a code covers: the purpose and the account, so a code never serves
/// another, and where it was sent, so it stops working when that changes. The label keeps it
/// apart from the codes of `email_verifications`.
fn code_message(purpose: Purpose, user_id: &str, destination_mac: &str, code: &str) -> String {
    format!(
        "synapse-lab:v1:verification-code:{}:{user_id}:{destination_mac}:{code}",
        purpose.as_str()
    )
}

/// A code about to be stored.
pub(crate) struct NewCode<'a> {
    pub user_id: &'a str,
    pub purpose: Purpose,
    pub method: Method,
    /// The keyed hash of the address or number it is sent to.
    pub destination_mac: &'a str,
    pub code: &'a str,
    pub ttl_seconds: i64,
    /// The queued message the code went out in.
    pub outbox_id: Option<&'a str>,
}

/// Stores a code, replacing the account's earlier one for the same purpose. Only a keyed hash is
/// kept.
pub(crate) async fn save_code_tx(
    tx: &mut Transaction<'_, Sqlite>,
    state: &AppState,
    new: &NewCode<'_>,
    now: i64,
) -> Result<(), ApiError> {
    let mac = hmac_sha256_hex(
        state.hmac_secret.as_ref(),
        &code_message(new.purpose, new.user_id, new.destination_mac, new.code),
    )
    .map_err(ApiError::internal_from("hmac verification code"))?;
    sqlx::query(
        r#"INSERT INTO verification_codes
           (user_id, purpose, method, code_mac, destination_mac, wrong_count, created_at,
            expires_at, outbox_id)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
           ON CONFLICT(user_id, purpose) DO UPDATE SET
             method = excluded.method, code_mac = excluded.code_mac,
             destination_mac = excluded.destination_mac, wrong_count = 0,
             created_at = excluded.created_at, expires_at = excluded.expires_at,
             outbox_id = excluded.outbox_id"#,
    )
    .bind(new.user_id)
    .bind(new.purpose.as_str())
    .bind(new.method.as_str())
    .bind(mac)
    .bind(new.destination_mac)
    .bind(now)
    .bind(now + new.ttl_seconds)
    .bind(new.outbox_id)
    .execute(&mut **tx)
    .await
    .map_err(ApiError::internal_from("save verification code"))?;
    Ok(())
}

/// When the account's current code for `purpose` was made, if it has one.
pub(crate) async fn issued_at_tx(
    tx: &mut Transaction<'_, Sqlite>,
    user_id: &str,
    purpose: Purpose,
) -> Result<Option<i64>, ApiError> {
    sqlx::query_scalar(
        "SELECT created_at FROM verification_codes WHERE user_id = ? AND purpose = ?",
    )
    .bind(user_id)
    .bind(purpose.as_str())
    .fetch_optional(&mut **tx)
    .await
    .map_err(ApiError::internal_from("read last verification code"))
}

/// A code somebody typed.
pub(crate) struct CodeAttempt<'a> {
    pub user_id: &'a str,
    pub purpose: Purpose,
    /// The keyed hash of the address or number that is proven now; `None` if there is none.
    pub destination_mac: Option<&'a str>,
    pub code: &'a str,
    /// Wrong tries that delete the code.
    pub max_wrong: i64,
}

/// What a typed code came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CodeCheck {
    Right,
    /// Wrong, expired, used up or never sent; `remaining` tries while the code still works.
    Refused {
        remaining: Option<i64>,
    },
}

/// Checks a typed code. A wrong try is counted and a code that can no longer work is deleted, so
/// **the caller commits also when this answers `Refused`**. A right code stays until the
/// caller uses it up with [`delete_code_tx`].
pub(crate) async fn check_code_tx(
    tx: &mut Transaction<'_, Sqlite>,
    state: &AppState,
    attempt: &CodeAttempt<'_>,
    now: i64,
) -> Result<CodeCheck, ApiError> {
    const GONE: CodeCheck = CodeCheck::Refused { remaining: None };
    let row: Option<(String, String, i64, i64)> = sqlx::query_as(
        "SELECT code_mac, destination_mac, wrong_count, expires_at \
         FROM verification_codes WHERE user_id = ? AND purpose = ?",
    )
    .bind(attempt.user_id)
    .bind(attempt.purpose.as_str())
    .fetch_optional(&mut **tx)
    .await
    .map_err(ApiError::internal_from("read verification code"))?;
    let Some((stored, destination_mac, wrong, expires_at)) = row else {
        return Ok(GONE);
    };
    if expires_at <= now || attempt.destination_mac != Some(destination_mac.as_str()) {
        // Expired, or sent to somewhere the account no longer has or no longer proves.
        delete_code_tx(tx, attempt.user_id, attempt.purpose).await?;
        return Ok(GONE);
    }
    if verify_hmac_sha256_hex(
        state.hmac_secret.as_ref(),
        &code_message(
            attempt.purpose,
            attempt.user_id,
            &destination_mac,
            attempt.code,
        ),
        &stored,
    ) {
        return Ok(CodeCheck::Right);
    }
    let remaining = attempt.max_wrong - wrong - 1;
    if remaining <= 0 {
        delete_code_tx(tx, attempt.user_id, attempt.purpose).await?;
    } else {
        sqlx::query(
            "UPDATE verification_codes SET wrong_count = ? WHERE user_id = ? AND purpose = ?",
        )
        .bind(wrong + 1)
        .bind(attempt.user_id)
        .bind(attempt.purpose.as_str())
        .execute(&mut **tx)
        .await
        .map_err(ApiError::internal_from("count wrong verification code"))?;
    }
    Ok(CodeCheck::Refused {
        remaining: (remaining > 0).then_some(remaining),
    })
}

/// The code an account is waiting to enter for one purpose, as the account screen needs it.
pub(crate) struct Waiting {
    pub destination_mac: String,
    pub outbox_id: Option<String>,
    pub created_at: i64,
    pub expires_at: i64,
}

pub(crate) async fn waiting_code(
    db: &sqlx::SqlitePool,
    user_id: &str,
    purpose: Purpose,
) -> Result<Option<Waiting>, ApiError> {
    let row: Option<(String, Option<String>, i64, i64)> = sqlx::query_as(
        "SELECT destination_mac, outbox_id, created_at, expires_at \
         FROM verification_codes WHERE user_id = ? AND purpose = ?",
    )
    .bind(user_id)
    .bind(purpose.as_str())
    .fetch_optional(db)
    .await
    .map_err(ApiError::internal_from("read waiting verification code"))?;
    Ok(row.map(
        |(destination_mac, outbox_id, created_at, expires_at)| Waiting {
            destination_mac,
            outbox_id,
            created_at,
            expires_at,
        },
    ))
}

pub(crate) async fn delete_code_tx(
    tx: &mut Transaction<'_, Sqlite>,
    user_id: &str,
    purpose: Purpose,
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM verification_codes WHERE user_id = ? AND purpose = ?")
        .bind(user_id)
        .bind(purpose.as_str())
        .execute(&mut **tx)
        .await
        .map_err(ApiError::internal_from("use up verification code"))?;
    Ok(())
}
