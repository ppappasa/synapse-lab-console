//! The server log line of one request (issue #138, ADR-0059).
//!
//! Every request gets an ID that its answer carries as `X-Request-Id` and that everything logged
//! while handling it carries too. When it is done, one line is written: an error for a `5xx`, a
//! warning for a slow request, and a debug line, normally switched off, for the rest. The line
//! never holds the path as sent, the query, the body, a header or the caller's address; the proxy
//! in front keeps the full access log.

use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use axum::extract::{MatchedPath, Request};
use axum::http::header::{HeaderName, HeaderValue};
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::middleware::Next;
use axum::response::Response;
use synapse_lab_crypto::generate_prefixed_id;
use tracing::{debug, error, error_span, warn, Instrument, Level};

use crate::error::ErrorCode;

const REQUEST_ID_HEADER: HeaderName = HeaderName::from_static("x-request-id");
const SLOW_REQUEST: Duration = Duration::from_secs(3);

/// Filled by the extractor that authenticated the request.
#[derive(Clone, Default)]
pub(crate) struct CallerSlot(Arc<OnceLock<String>>);

impl CallerSlot {
    pub(crate) fn user_id(&self) -> Option<&str> {
        self.0.get().map(String::as_str)
    }
}

/// Names the signed-in caller of this request.
pub(crate) fn note_caller(parts: &Parts, user_id: &str) {
    if let Some(slot) = parts.extensions.get::<CallerSlot>() {
        let _ = slot.0.set(user_id.to_owned());
    }
}

/// The outermost layer: it sees the final answer and lends the inner ones the caller's slot.
pub(crate) async fn log_request(mut req: Request, next: Next) -> Response {
    let started = Instant::now();
    // Made here even when the caller sent one, so nobody can choose what the log says.
    let id = generate_prefixed_id("req");
    let caller = CallerSlot::default();
    req.extensions_mut().insert(caller.clone());
    let route = req
        .extensions()
        .get::<MatchedPath>()
        .map_or("unmatched", MatchedPath::as_str);
    // An error-level span, so `RUST_LOG=error` does not take the ID off the error lines.
    let span = error_span!("request", id = %id, method = %req.method(), route);

    let mut res = next.run(req).instrument(span.clone()).await;

    let elapsed = started.elapsed();
    let status = res.status();
    let code = res.extensions().get::<ErrorCode>().map(|c| c.0.as_str());
    span.in_scope(|| {
        macro_rules! line {
            ($level:ident) => {
                $level!(
                    status = status.as_u16(),
                    code,
                    duration_ms = elapsed.as_millis() as u64,
                    user_id = caller.user_id(),
                    "request handled"
                )
            };
        }
        match level_of(status, elapsed) {
            Level::ERROR => line!(error),
            Level::WARN => line!(warn),
            _ => line!(debug),
        }
    });
    if let Ok(value) = HeaderValue::from_str(&id) {
        res.headers_mut().insert(REQUEST_ID_HEADER, value);
    }
    res
}

fn level_of(status: StatusCode, elapsed: Duration) -> Level {
    if status.is_server_error() {
        Level::ERROR
    } else if elapsed >= SLOW_REQUEST {
        Level::WARN
    } else {
        Level::DEBUG
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// TEST-REQLOG-004: only failures of the server and slow requests show at the default level.
    #[test]
    fn test_reqlog_004_failures_are_errors_and_slow_requests_warnings() {
        let quick = Duration::from_millis(2_999);
        for status in [
            StatusCode::OK,
            StatusCode::FORBIDDEN,
            StatusCode::TOO_MANY_REQUESTS,
        ] {
            assert_eq!(level_of(status, quick), Level::DEBUG);
            assert_eq!(level_of(status, SLOW_REQUEST), Level::WARN);
        }
        for status in [
            StatusCode::INTERNAL_SERVER_ERROR,
            StatusCode::SERVICE_UNAVAILABLE,
        ] {
            assert_eq!(level_of(status, quick), Level::ERROR);
            assert_eq!(level_of(status, SLOW_REQUEST), Level::ERROR);
        }
    }
}
