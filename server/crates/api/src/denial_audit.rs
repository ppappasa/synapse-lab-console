//! Audit of refused requests (ADR-0058): a signed-in caller who is answered `403`.
//!
//! The extractors name the caller, the error response names its code, and this layer writes one
//! `access.denied` record from the two and the route. Only the route's shape
//! (`/admin/api/users/:id`), the method and the code are kept: never the path as sent, the query
//! or the body. The same refusal is written once in ten minutes, so a caller cannot grow the
//! never deleted log by repeating it.

use std::sync::{Arc, OnceLock};

use axum::extract::{MatchedPath, Request, State};
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::middleware::Next;
use axum::response::Response;
use serde_json::json;
use synapse_lab_domain::format_unix_utc;
use tracing::warn;

use crate::auth_extractors::record_audit_tx;
use crate::error::{ApiError, ErrorCode};
use crate::state::AppState;

const REPEAT_WINDOW_SECONDS: i64 = 10 * 60;

/// Filled by the extractor that authenticated the request.
#[derive(Clone, Default)]
struct CallerSlot(Arc<OnceLock<String>>);

/// Names the signed-in caller of this request.
pub(crate) fn note_caller(parts: &Parts, user_id: &str) {
    if let Some(slot) = parts.extensions.get::<CallerSlot>() {
        let _ = slot.0.set(user_id.to_owned());
    }
}

pub(crate) async fn record_denials(
    State(state): State<Arc<AppState>>,
    mut req: Request,
    next: Next,
) -> Response {
    let slot = CallerSlot::default();
    req.extensions_mut().insert(slot.clone());
    let route = req
        .extensions()
        .get::<MatchedPath>()
        .map(|m| m.as_str().to_owned());
    let method = req.method().as_str().to_owned();
    let res = next.run(req).await;
    if res.status() == StatusCode::FORBIDDEN {
        if let (Some(user_id), Some(route)) = (slot.0.get(), route) {
            let code = res.extensions().get::<ErrorCode>().map(|c| c.0.as_str());
            let code = code.unwrap_or("forbidden");
            // The refusal stands whether or not it could be written down.
            if let Err(err) = record(&state, user_id, &method, &route, code).await {
                warn!(code = %err.body.code, "could not record a refused request");
            }
        }
    }
    res
}

async fn record(
    state: &AppState,
    user_id: &str,
    method: &str,
    route: &str,
    code: &str,
) -> Result<(), ApiError> {
    let now = state.clock.now_unix();
    let since = format_unix_utc(now - REPEAT_WINDOW_SECONDS);
    let repeated = || {
        sqlx::query_as::<_, (bool,)>(
            r#"SELECT EXISTS(SELECT 1 FROM audit_logs
                 WHERE actor_id = ? AND created_at > ? AND action = 'access.denied'
                   AND target_id = ? AND json_extract(metadata_json, '$.method') = ?
                   AND json_extract(metadata_json, '$.code') = ?)"#,
        )
        .bind(user_id)
        .bind(&since)
        .bind(route)
        .bind(method)
        .bind(code)
    };
    // Read first so that a repeated refusal takes no write lock.
    let (seen,) = repeated()
        .fetch_one(&state.db)
        .await
        .map_err(|_| ApiError::internal("check repeated refusal"))?;
    if seen {
        return Ok(());
    }
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(|_| ApiError::internal("begin refusal audit"))?;
    // Writing first takes the write lock, so parallel refusals leave one record.
    sqlx::query("UPDATE users SET version = version WHERE id = ?")
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(|_| ApiError::internal("lock refusal audit"))?;
    let (seen,) = repeated()
        .fetch_one(&mut *tx)
        .await
        .map_err(|_| ApiError::internal("check repeated refusal"))?;
    if seen {
        return Ok(());
    }
    record_audit_tx(
        &mut tx,
        now,
        Some(user_id),
        "access.denied",
        "route",
        Some(route),
        None,
        "DENIED",
        Some(&json!({ "method": method, "code": code })),
    )
    .await?;
    tx.commit()
        .await
        .map_err(|_| ApiError::internal("commit refusal audit"))
}
