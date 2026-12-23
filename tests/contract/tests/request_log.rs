//! The server log line of one request (issue #138, ADR-0059; `TEST-REQLOG-001` to
//! `TEST-REQLOG-003`, `TEST-REQLOG-005`): a failed request can be found by the ID its answer carried, and the line
//! holds nothing the caller sent.
//!
//! The log is captured for the whole test binary, so each test reads only the lines of its own
//! request IDs.

use std::collections::HashSet;
use std::io::Write;
use std::sync::{Arc, Mutex, OnceLock};

use http::{Method, StatusCode};
use serde_json::json;
use synapse_lab_contract_tests::two_factor_fixtures::*;
use synapse_lab_contract_tests::TestResponse;
use tracing_subscriber::EnvFilter;

#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl Write for Captured {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Starts capturing (once per test binary) with the request lines of every level switched on.
fn capture() -> &'static Captured {
    static LOG: OnceLock<Captured> = OnceLock::new();
    LOG.get_or_init(|| {
        let log = Captured::default();
        let writer = log.clone();
        tracing_subscriber::fmt()
            .with_env_filter(EnvFilter::new("warn,synapse_lab_api=debug"))
            .with_ansi(false)
            .with_writer(move || writer.clone())
            .init();
        log
    })
}

fn request_id(resp: &TestResponse) -> String {
    let mut ids = resp.headers.get_all("x-request-id").iter();
    let id = ids.next().expect("X-Request-Id").to_str().unwrap();
    assert!(ids.next().is_none(), "one ID only");
    assert!(id.starts_with("req_") && id.len() > 20, "{id}");
    id.to_owned()
}

fn lines_of(log: &Captured, id: &str) -> Vec<String> {
    let all = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
    all.lines()
        .filter(|l| l.contains(id))
        .map(str::to_owned)
        .collect()
}

#[tokio::test]
async fn test_reqlog_001_a_failed_request_is_found_by_the_id_of_its_answer() {
    let log = capture();
    let w = world().await;
    sqlx::query("DROP TABLE audit_logs")
        .execute(&w.server.db)
        .await
        .unwrap();

    let resp = w.admin.get("/admin/api/audit-logs?q=Hong-Gildong").await;
    let id = request_id(&resp);
    // TEST-CAUSE-001: the answer says nothing about the cause, the log does.
    let answer = String::from_utf8(resp.body.clone()).unwrap();
    assert!(!answer.contains("audit_logs"), "{answer}");
    refused(resp, StatusCode::INTERNAL_SERVER_ERROR, "internal_error");

    let lines = lines_of(log, &id);
    assert_eq!(lines.len(), 2, "{lines:#?}");
    // What the handler logged on the way carries the ID too.
    assert!(lines[0].contains("internal server error"), "{}", lines[0]);
    assert!(
        lines[0].contains("cause=database error 1: no such table: audit_logs"),
        "{}",
        lines[0]
    );
    let done = &lines[1];
    assert!(done.contains(" ERROR "), "{done}");
    for part in [
        "method=GET",
        "route=\"/admin/api/audit-logs\"",
        "status=500",
        "code=\"internal_error\"",
        "duration_ms=",
        "user_id=\"usr_",
    ] {
        assert!(done.contains(part), "{part} in {done}");
    }
    assert!(lines.iter().all(|l| !l.contains("Hong-Gildong")));
}

#[tokio::test]
async fn test_cause_005_a_failed_readiness_check_says_why() {
    let log = capture();
    let w = world().await;
    std::fs::rename(&w.server.blob_dir, w.server.blob_dir.with_extension("gone")).unwrap();

    let resp = w.server.client().get("/readyz").await;
    let id = request_id(&resp);
    let body = refused(resp, StatusCode::SERVICE_UNAVAILABLE, "service_unavailable");
    assert_eq!(body.message, "blob store check failed");
    let lines = lines_of(log, &id);
    assert!(
        lines[0].contains("blob store check failed") && lines[0].contains("os error 2"),
        "{lines:#?}"
    );
}

#[tokio::test]
async fn test_reqlog_002_other_requests_are_debug_lines_without_anything_sent() {
    let log = capture();
    let w = world().await;

    let resp = w
        .admin
        .request_with_headers(
            Method::GET,
            "/admin/api/users/usr_typed-by-hand?q=Hong-Gildong",
            None,
            &[
                ("x-forwarded-for", "198.51.100.7"),
                ("user-agent", "Marker-Agent"),
            ],
        )
        .await;
    assert_eq!(resp.status, StatusCode::NOT_FOUND);
    let lines = lines_of(log, &request_id(&resp));
    assert_eq!(lines.len(), 1, "{lines:#?}");
    let line = &lines[0];
    assert!(line.contains(" DEBUG "), "{line}");
    assert!(line.contains("route=\"/admin/api/users/:id\""), "{line}");
    assert!(line.contains("status=404"), "{line}");
    for sent in [
        "typed-by-hand",
        "Hong-Gildong",
        "198.51.100.7",
        "Marker-Agent",
    ] {
        assert!(!line.contains(sent), "{sent} in {line}");
    }

    // The app side names its caller as well, and a caller who is not signed in has no name.
    let resp = w.alice.get("/v1/synapse-lab/me").await;
    let line = lines_of(log, &request_id(&resp)).remove(0);
    assert!(
        line.contains(&format!("user_id=\"{}\"", w.alice_id)),
        "{line}"
    );
    let resp = w.server.client().get("/v1/synapse-lab/me").await;
    assert_eq!(resp.status, StatusCode::UNAUTHORIZED);
    let line = lines_of(log, &request_id(&resp)).remove(0);
    assert!(!line.contains("user_id"), "{line}");

    // An address no route answers is not written down either.
    let resp = w.server.client().get("/no/such-Marker-path").await;
    assert_eq!(resp.status, StatusCode::NOT_FOUND);
    let line = lines_of(log, &request_id(&resp)).remove(0);
    assert!(line.contains("route=\"unmatched\""), "{line}");
    assert!(!line.contains("such-Marker-path"), "{line}");
}

#[tokio::test]
async fn test_reqlog_003_the_server_makes_the_id_and_every_answer_has_its_own() {
    capture();
    let w = world().await;
    let mut seen = HashSet::new();
    for path in ["/healthz", "/healthz", "/console/", "/nowhere"] {
        let resp = w
            .server
            .client()
            .request_with_headers(Method::GET, path, None, &[("x-request-id", "req_chosen")])
            .await;
        let id = request_id(&resp);
        assert_ne!(id, "req_chosen");
        assert!(seen.insert(id), "{path}");
    }
}

#[tokio::test]
async fn test_reqlog_005_work_done_after_the_answer_keeps_the_id() {
    let log = capture();
    let w = world().await;
    sqlx::query("DROP TABLE audit_logs")
        .execute(&w.server.db)
        .await
        .unwrap();

    let resp = w
        .server
        .client()
        .post_json(
            "/v1/synapse-lab/recovery/password/admin-request",
            &json!({ "loginId": "alice.dev", "name": "Alice Dev" }),
        )
        .await;
    // The caller is told the same as always, so the log is the only place the failure shows.
    assert_eq!(resp.status, StatusCode::ACCEPTED);
    w.server.state().wait_recovery_requests_filed().await;

    let lines = lines_of(log, &request_id(&resp));
    assert!(
        lines
            .iter()
            .any(|l| l.contains(" WARN ") && l.contains("recovery request could not be filed")),
        "{lines:#?}"
    );
    assert!(lines.iter().all(|l| !l.contains("alice.dev")));
}
